import { summarizeInvoice } from './invoices.js';

/*
 * The business view's arithmetic, kept pure so it can be tested without a database. Money is
 * added in whole cents, and every invoice figure comes from summarizeInvoice, so the business
 * view always agrees with the invoice pages.
 */

const CENTS = 100;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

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
 * @returns {Map<string, number>} Weddings with nothing overdue are absent.
 */
const overdueByWedding = (invoices, today) => {
    const cents = new Map();
    for (const invoice of invoices) {
        const overdue = toCents(summarizeInvoice(invoice, today).overdue);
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
 * @param {{weddings: Array<{id: string, name: string, wedding_date: string|null, overdue_tasks: number, overdue_decisions: number, budget_limit: number, committed: number}>, overduePayments: Map<string, number>, overdueInstallments: Map<string, number>}} facts
 *   overduePayments: number of overdue vendor payments per wedding id; overdueInstallments: amount
 *   overdue on the planner's invoices per wedding id.
 * @param {string} today - YYYY-MM-DD.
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
                const days = daysBetween(today, wedding.wedding_date);
                if (days >= 0 && days <= soonDays) reasons.unshift({ key: 'business.risk.soon', vars: { days } });
            }
            return { id: wedding.id, name: wedding.name, wedding_date: wedding.wedding_date, reasons };
        })
        .filter((wedding) => wedding.reasons.length > 0);

export { shiftMonth, monthRange, summarizeRevenue, overdueByWedding, conversionPct, weddingRisks };
