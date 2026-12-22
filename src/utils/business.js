import { summarizeInvoice } from './invoices.js';

/*
 * The business view's arithmetic, kept pure so it can be tested without a database. Money is
 * added in whole cents, and every invoice figure comes from summarizeInvoice, so the business
 * view always agrees with the invoice pages.
 */

const CENTS = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MINUTES_PER_HOUR = 60;
const PERCENT = 100;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const toCents = (amount) => Math.round(amount * CENTS);
const toAmount = (cents) => cents / CENTS;

/**
 * The month `delta` months after (or before) a YYYY-MM month.
 * @param {string} month - YYYY-MM.
 * @param {number} delta
 * @returns {string} YYYY-MM.
 */
const shiftMonth = (month, delta) => {
    const [year, monthNumber] = month.split('-').map(Number);
    return new Date(Date.UTC(year, monthNumber - 1 + delta, 1)).toISOString().slice(0, 7);
};

/**
 * `count` consecutive months starting with `from`.
 * @param {string} from - YYYY-MM.
 * @param {number} count
 * @returns {string[]}
 */
const monthRange = (from, count) => Array.from({ length: count }, (_, index) => shiftMonth(from, index));

/** Days from one YYYY-MM-DD date to another (negative when `to` is earlier). */
const daysBetween = (from, to) =>
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / MS_PER_DAY);

/**
 * A planner's revenue from their invoices (models/invoices.js findPlannerInvoices).
 *   invoiced:    totals of invoices that are not void, in the month they were issued
 *   collected:   payments less refunds, in the month they were received (a voided invoice's
 *                payments were still received; a refund recorded on it takes them back out)
 *   outstanding: what open invoices still owe now (an overpaid invoice owes nothing)
 *   overdue:     the part of that past an installment's due date
 * Months and years are those of the stored dates, which are calendar days, so no time zone moves them.
 * @param {Array<Object>} invoices - With lines, installments, payments, voided and issued_on.
 * @param {string} today - YYYY-MM-DD (todayIso()).
 * @param {number} months - How many months of history, this month included.
 * @returns {{thisMonth: {invoiced: number, collected: number}, thisYear: {invoiced: number, collected: number}, outstanding: number, overdue: number, months: Array<{month: string, invoiced: number, collected: number}>, largest: number}}
 */
const summarizeRevenue = (invoices, today, months) => {
    const thisMonth = today.slice(0, 7);
    const thisYear = today.slice(0, 4);
    const history = new Map(
        monthRange(shiftMonth(thisMonth, 1 - months), months).map((month) => [month, { invoiced: 0, collected: 0 }])
    );
    const month = { invoiced: 0, collected: 0 };
    const year = { invoiced: 0, collected: 0 };
    const add = (figure, when, cents) => {
        if (cents === 0) return;
        const row = history.get(when.slice(0, 7));
        if (row) row[figure] += cents;
        if (when.slice(0, 7) === thisMonth) month[figure] += cents;
        if (when.slice(0, 4) === thisYear) year[figure] += cents;
    };
    let outstanding = 0;
    let overdue = 0;

    for (const invoice of invoices) {
        const summary = summarizeInvoice(invoice, today);
        if (!invoice.voided) add('invoiced', invoice.issued_on, toCents(summary.total));
        outstanding += Math.max(toCents(summary.balance), 0);
        overdue += toCents(summary.overdue);

        const byMonth = new Map();
        for (const payment of invoice.payments) {
            const key = payment.received_on.slice(0, 7);
            byMonth.set(key, [...(byMonth.get(key) ?? []), payment]);
        }
        for (const [key, payments] of byMonth) {
            const collected = summarizeInvoice({ ...invoice, payments }, today).paid;
            add('collected', `${key}-01`, toCents(collected));
        }
    }

    const rows = [...history].map(([key, figures]) => ({
        month: key,
        invoiced: toAmount(figures.invoiced),
        collected: toAmount(figures.collected)
    }));
    return {
        thisMonth: { invoiced: toAmount(month.invoiced), collected: toAmount(month.collected) },
        thisYear: { invoiced: toAmount(year.invoiced), collected: toAmount(year.collected) },
        outstanding: toAmount(outstanding),
        overdue: toAmount(overdue),
        months: rows,
        // The bars of the month table are drawn against the largest figure in it.
        largest: Math.max(0, ...rows.flatMap((row) => [row.invoiced, row.collected]))
    };
};

/**
 * What each wedding's clients owe the planner past an installment's due date, from summarizeInvoice.
 * @param {Array<Object>} invoices - As for summarizeRevenue, each with `wedding_id`.
 * @param {string} today - YYYY-MM-DD.
 * @param {Map<string, string>} [dayOf] - The day where each wedding is (CLD-098), by wedding id;
 *        weddings not in it use `today`.
 * @returns {Map<string, number>} Weddings with nothing overdue are absent.
 */
const overdueByWedding = (invoices, today, dayOf = new Map()) => {
    const cents = new Map();
    for (const invoice of invoices) {
        const overdue = toCents(summarizeInvoice(invoice, dayOf.get(invoice.wedding_id) ?? today).overdue);
        if (overdue > 0) cents.set(invoice.wedding_id, (cents.get(invoice.wedding_id) ?? 0) + overdue);
    }
    return new Map([...cents].map(([id, total]) => [id, toAmount(total)]));
};

/**
 * Booked leads as a whole percent of the leads decided either way (booked plus lost).
 * @param {{booked: number, lost: number}} pipeline
 * @returns {number|null} Null when none was decided yet.
 */
const conversionPct = ({ booked, lost }) => (booked + lost === 0 ? null : Math.round((booked / (booked + lost)) * 100));

/**
 * The weddings at risk and why. A wedding is at risk when it has at least one problem: overdue
 * tasks, decisions waiting past their due date, overdue vendor payments, overdue client
 * installments, or more committed than its budget limit. Being within `soonDays` adds a reason of
 * its own, and so does having no date. Reasons are shown, never turned into a score.
 * @param {{weddings: Array<{id: string, name: string, wedding_date: string|null, today?: string, overdue_tasks: number, overdue_decisions: number, budget_limit: number, committed: number}>, overduePayments: Map<string, number>, overdueInstallments: Map<string, number>}} facts
 *   overduePayments: number of overdue vendor payments per wedding id; overdueInstallments: amount
 *   overdue on the planner's invoices per wedding id.
 * @param {string} today - YYYY-MM-DD; a wedding's own `today` (the day where it is) wins.
 * @param {number} soonDays
 * @returns {Array<{id: string, name: string, wedding_date: string|null, reasons: Array<{key: string, vars: Object}>}>}
 *   In the order given (soonest wedding first, undated last).
 */
const weddingRisks = ({ weddings, overduePayments, overdueInstallments }, today, soonDays) =>
    weddings
        .map((wedding) => {
            const problems = [];
            if (wedding.overdue_tasks > 0)
                problems.push({ key: 'business.risk.tasks', vars: { count: wedding.overdue_tasks } });
            if (wedding.overdue_decisions > 0)
                problems.push({ key: 'business.risk.decisions', vars: { count: wedding.overdue_decisions } });
            const payments = overduePayments.get(wedding.id) ?? 0;
            if (payments > 0) problems.push({ key: 'business.risk.payments', vars: { count: payments } });
            const installments = overdueInstallments.get(wedding.id) ?? 0;
            if (installments > 0) problems.push({ key: 'business.risk.installments', vars: { amount: installments } });
            const over = toCents(wedding.committed) - toCents(wedding.budget_limit);
            if (wedding.budget_limit > 0 && over > 0)
                problems.push({ key: 'business.risk.overBudget', vars: { amount: toAmount(over) } });

            const reasons = [...problems];
            if (wedding.wedding_date === null) reasons.push({ key: 'business.risk.noDate', vars: {} });
            else if (problems.length > 0) {
                const days = daysBetween(wedding.today ?? today, wedding.wedding_date);
                if (days >= 0 && days <= soonDays) reasons.unshift({ key: 'business.risk.soon', vars: { days } });
            }
            return { id: wedding.id, name: wedding.name, wedding_date: wedding.wedding_date, reasons };
        })
        .filter((wedding) => wedding.reasons.length > 0);

/**
 * The month a drill-down was asked for (?month=), if the business view shows it: one of the
 * `months` months of the revenue table (this month and back) or of the weddings table (this
 * month and ahead). Anything else, including a badly formed value, opens nothing.
 * @param {unknown} value - From the query string.
 * @param {string} thisMonth - YYYY-MM.
 * @param {number} months
 * @returns {string|null} YYYY-MM.
 */
const readDrillMonth = (value, thisMonth, months) => {
    if (typeof value !== 'string' || !MONTH.test(value)) return null;
    const first = shiftMonth(thisMonth, 1 - months);
    const last = shiftMonth(thisMonth, months - 1);
    return value >= first && value <= last ? value : null;
};

/**
 * A month's logged hours against the hours the planner can work, and what the hours brought in.
 * Money is added in whole cents: the value of the hours at the planner's rates (findTimeTotals
 * rounds each wedding's amount to the cent) and what was collected per hour logged.
 * @param {{minutes: number, monthlyHours: number, collected: number, totals: Array<{wedding_id: string, wedding_name: string, minutes: number, amount: number|null, unpriced_minutes: number}>}} facts
 *   collected: the month's collected amount from summarizeRevenue (0 for months it does not cover).
 * @returns {{minutes: number, budgetMinutes: number, usedPct: number, leftMinutes: number, overMinutes: number, value: number, unratedMinutes: number, perHour: number|null, weddings: Array<{id: string, name: string, minutes: number, amount: number|null}>}}
 */
const hoursAgainstBudget = ({ minutes, monthlyHours, collected, totals }) => {
    const budgetMinutes = monthlyHours * MINUTES_PER_HOUR;
    const valueCents = totals.reduce((sum, row) => sum + (row.amount === null ? 0 : toCents(row.amount)), 0);
    // Minutes with neither a cost code rate nor a wedding rate (findTimeTotals prices each entry).
    const unratedMinutes = totals.reduce((sum, row) => sum + row.unpriced_minutes, 0);
    return {
        minutes,
        budgetMinutes,
        usedPct: Math.round((minutes / budgetMinutes) * PERCENT),
        leftMinutes: Math.max(budgetMinutes - minutes, 0),
        overMinutes: Math.max(minutes - budgetMinutes, 0),
        value: toAmount(valueCents),
        unratedMinutes,
        perHour: minutes > 0 ? toAmount(Math.round((toCents(collected) * MINUTES_PER_HOUR) / minutes)) : null,
        weddings: totals.map((row) => ({
            id: row.wedding_id,
            name: row.wedding_name,
            minutes: row.minutes,
            amount: row.amount
        }))
    };
};

/**
 * Whether the planner has room for more work in a month (this month or one ahead), from inputs
 * they can check on screen:
 *   per wedding:  the minutes they logged in the history months, divided by the number of
 *                 wedding-months (each month counts each wedding they logged time on once)
 *   active:       their current weddings still to come in that month (dated in it or later), and
 *                 undated ones, which still need planning
 *   expected:     active × per wedding; this month, never less than what is already logged
 * The verdict compares expected with the hours they can work:
 *   room      under roomPct; spareWeddings says how many more weddings fit before 100%
 *   near      roomPct to 100%
 *   automate  over 100% up to automatePct: automation or part-time help may cover the gap
 *   hire      over automatePct: extraPlanners more planners working the same hours
 *   unknown   no time logged in the history months, so nothing to average
 * @param {{month: string, thisMonth: string, monthlyHours: number, loggedMinutes: number, history: Array<{minutes: number, weddings: number}>, weddings: Array<{wedding_date: string|null}>}} facts
 * @param {{roomPct: number, automatePct: number}} thresholds
 * @returns {{historyMinutes: number, weddingMonths: number, perWeddingMinutes: number|null, active: number, undated: number, expectedMinutes: number|null, budgetMinutes: number, pct: number|null, verdict: 'room'|'near'|'automate'|'hire'|'unknown', spareWeddings: number, overMinutes: number, extraPlanners: number}}
 */
const assessBandwidth = (
    { month, thisMonth, monthlyHours, loggedMinutes, history, weddings },
    { roomPct, automatePct }
) => {
    const budgetMinutes = monthlyHours * MINUTES_PER_HOUR;
    const historyMinutes = history.reduce((sum, row) => sum + row.minutes, 0);
    const weddingMonths = history.reduce((sum, row) => sum + row.weddings, 0);
    const monthStart = `${month}-01`;
    const stillToCome = weddings.filter((w) => w.wedding_date === null || w.wedding_date >= monthStart);
    const undated = stillToCome.filter((w) => w.wedding_date === null).length;
    const base = { historyMinutes, weddingMonths, active: stillToCome.length, undated, budgetMinutes };
    const none = { spareWeddings: 0, overMinutes: 0, extraPlanners: 0 };
    if (weddingMonths === 0)
        return { ...base, ...none, perWeddingMinutes: null, expectedMinutes: null, pct: null, verdict: 'unknown' };

    const perWeddingMinutes = Math.round(historyMinutes / weddingMonths);
    const forecast = stillToCome.length * perWeddingMinutes;
    const expectedMinutes = month === thisMonth ? Math.max(forecast, loggedMinutes) : forecast;
    return {
        ...base,
        ...judgeBandwidth(
            { expectedMinutes, budgetMinutes, perWeddingMinutes, plannerMinutes: budgetMinutes },
            {
                roomPct,
                automatePct
            }
        )
    };
};

/**
 * The verdict, shared by one planner's answer and the whole business's.
 * @param {{expectedMinutes: number, budgetMinutes: number, perWeddingMinutes: number, plannerMinutes: number}} facts
 *   plannerMinutes: the hours one planner works a month, to count how many more planners are needed.
 * @param {{roomPct: number, automatePct: number}} thresholds
 */
const judgeBandwidth = (
    { expectedMinutes, budgetMinutes, perWeddingMinutes, plannerMinutes },
    { roomPct, automatePct }
) => {
    const pct = Math.round((expectedMinutes / budgetMinutes) * PERCENT);
    const overMinutes = Math.max(expectedMinutes - budgetMinutes, 0);
    let verdict = 'hire';
    if (pct < roomPct) verdict = 'room';
    else if (expectedMinutes <= budgetMinutes) verdict = 'near';
    else if (pct <= automatePct) verdict = 'automate';
    return {
        perWeddingMinutes,
        expectedMinutes,
        pct,
        verdict,
        spareWeddings: Math.max(Math.floor((budgetMinutes - expectedMinutes) / perWeddingMinutes), 0),
        overMinutes,
        extraPlanners: verdict === 'hire' ? Math.ceil(overMinutes / plannerMinutes) : 0
    };
};

/**
 * Whether the business as a whole has room for more work in a month: every planner's own answer
 * from assessBandwidth, added up. Planners with no time logged in the history months have no
 * average to forecast with, so they are left out (counted in `unknownPlanners`) rather than
 * counted as free. With one planner the answer is that planner's own.
 *   per wedding:  all the history minutes over all the wedding-months, to count spare weddings
 *   expected:     the sum of each planner's expected minutes, against the sum of their hours
 *   more planners: the minutes over, in planners working the average hours of those counted
 * @param {Array<ReturnType<typeof assessBandwidth>>} assessments
 * @param {{roomPct: number, automatePct: number}} thresholds
 * @returns {{planners: number, unknownPlanners: number, historyMinutes: number, weddingMonths: number, perWeddingMinutes: number|null, active: number, undated: number, expectedMinutes: number|null, budgetMinutes: number, pct: number|null, verdict: 'room'|'near'|'automate'|'hire'|'unknown', spareWeddings: number, overMinutes: number, extraPlanners: number}}
 */
const assessTeamBandwidth = (assessments, thresholds) => {
    const known = assessments.filter((a) => a.verdict !== 'unknown');
    const sum = (key) => known.reduce((total, a) => total + a[key], 0);
    const base = {
        planners: known.length,
        unknownPlanners: assessments.length - known.length,
        historyMinutes: sum('historyMinutes'),
        weddingMonths: sum('weddingMonths'),
        active: sum('active'),
        undated: sum('undated'),
        budgetMinutes: sum('budgetMinutes')
    };
    if (known.length === 0)
        return {
            ...base,
            perWeddingMinutes: null,
            expectedMinutes: null,
            pct: null,
            verdict: 'unknown',
            spareWeddings: 0,
            overMinutes: 0,
            extraPlanners: 0
        };
    return {
        ...base,
        ...judgeBandwidth(
            {
                expectedMinutes: sum('expectedMinutes'),
                budgetMinutes: base.budgetMinutes,
                perWeddingMinutes: Math.round(base.historyMinutes / base.weddingMonths),
                plannerMinutes: base.budgetMinutes / known.length
            },
            thresholds
        )
    };
};

/**
 * How many weddings fall in each month from `fromMonth` on (months with none count 0), each
 * wedding once even when several of the planners work on it.
 * @param {Array<{id: string, wedding_date: string|null}>} weddings
 * @param {string} fromMonth - YYYY-MM.
 * @param {number} months
 * @returns {Array<{month: string, weddings: number}>}
 */
const weddingsPerMonth = (weddings, fromMonth, months) => {
    const counts = new Map(monthRange(fromMonth, months).map((month) => [month, new Set()]));
    for (const w of weddings) counts.get(w.wedding_date?.slice(0, 7))?.add(w.id);
    return [...counts].map(([month, ids]) => ({ month, weddings: ids.size }));
};

/**
 * One row of the agency Team page (CLD-018 release 3, decision D2): a planner's, or the company's,
 * figures as totals only. Built from the same figures the business view uses (summarizeRevenue,
 * weddingsPerMonth, findWeddingRiskCounts, findLeadPipeline), so a planner's row matches their
 * own /business page. Nothing in it names a wedding, a lead or a time entry.
 * @param {{revenue: ReturnType<typeof summarizeRevenue>, weddings: Array<{id: string, wedding_date: string|null}>, risks: Array<{overdue_tasks: number}>, minutes: number, pipeline: {byStage: Object<string, number>, booked: number}}} figures
 * @param {string} thisMonth - YYYY-MM.
 * @param {number} months - How many months ahead count as "the next months", this one included.
 * @returns {{weddingsThisMonth: number, weddingsAhead: number, overdueTasks: number, minutes: number, invoicedMonth: number, collectedMonth: number, invoicedYear: number, collectedYear: number, outstanding: number, openLeads: number, bookedLeads: number}}
 */
const teamRow = ({ revenue, weddings, risks, minutes, pipeline }, thisMonth, months) => {
    const perMonth = weddingsPerMonth(weddings, thisMonth, months);
    return {
        weddingsThisMonth: perMonth[0]?.weddings ?? 0,
        weddingsAhead: perMonth.reduce((sum, row) => sum + row.weddings, 0),
        overdueTasks: risks.reduce((sum, row) => sum + row.overdue_tasks, 0),
        minutes,
        invoicedMonth: revenue.thisMonth.invoiced,
        collectedMonth: revenue.thisMonth.collected,
        invoicedYear: revenue.thisYear.invoiced,
        collectedYear: revenue.thisYear.collected,
        outstanding: revenue.outstanding,
        // Open: every stage still being worked on (not booked, not lost).
        openLeads: Object.entries(pipeline.byStage)
            .filter(([stage]) => stage !== 'booked' && stage !== 'lost')
            .reduce((sum, [, total]) => sum + total, 0),
        bookedLeads: pipeline.booked
    };
};

export {
    shiftMonth,
    monthRange,
    summarizeRevenue,
    overdueByWedding,
    conversionPct,
    weddingRisks,
    readDrillMonth,
    hoursAgainstBudget,
    assessBandwidth,
    assessTeamBandwidth,
    weddingsPerMonth,
    teamRow
};
