import {
    BANDWIDTH_AUTOMATE_PCT,
    BANDWIDTH_HISTORY_MONTHS,
    BANDWIDTH_ROOM_PCT,
    BUSINESS_MONTHS,
    BUSINESS_SOON_DAYS,
    DEFAULT_MONTHLY_HOURS,
    LEAD_STAGES,
    INVOICE_CURRENCIES
} from '../constants.js';
import { findAdministeredPlanners, findAgencyForUser } from '../models/agencies.js';
import { countPlannerInvoicesNotIn, findPlannerInvoices } from '../models/invoices.js';
import { formatCurrency } from '../utils/format.js';
import { countLeadsDue, findLeadPipeline } from '../models/leads.js';
import { findPlannerPaymentsDue } from '../models/payments.js';
import { findCurrentWeddingDates, findWeddingRiskCounts } from '../models/planner.js';
import { findMonthlyTime, findTimeTotalsByMonth } from '../models/time.js';
import {
    assessBandwidth,
    assessTeamBandwidth,
    conversionPct,
    hoursAgainstBudget,
    overdueByWedding,
    readDrillMonth,
    shiftMonth,
    summarizeRevenue,
    teamRow,
    weddingRisks,
    weddingsPerMonth
} from '../utils/business.js';
import { todayIso } from '../utils/today.js';

const THRESHOLDS = { roomPct: BANDWIDTH_ROOM_PCT, automatePct: BANDWIDTH_AUTOMATE_PCT };

/** How many rows each wedding id has. */
const countByWedding = (rows) => {
    const counts = new Map();
    for (const row of rows) counts.set(row.wedding_id, (counts.get(row.wedding_id) ?? 0) + 1);
    return counts;
};

/** Each row once, by id (a wedding or invoice two of the planners share counts once). */
const uniqueById = (rows) => [...new Map(rows.map((row) => [row.id, row])).values()];

/**
 * The planners whose figures the business view adds up: every planner of the company the person
 * administers (decision D2: their totals only), or else just the person. The person comes first.
 * Never read from the request.
 * @param {{id: string, name: string, email: string, monthlyHours: number|null}} user - The session user.
 */
const findMonitoredPlanners = async (user) => {
    const agency = await findAgencyForUser(user.id);
    const self = { id: user.id, name: user.name || user.email, isSelf: true, monthlyHours: user.monthlyHours ?? null };
    if (agency?.role !== 'admin') return { agency, planners: [self] };
    const others = (await findAdministeredPlanners(user.id))
        .filter((row) => row.user_id !== user.id)
        .map((row) => ({
            id: row.user_id,
            name: row.display_name || row.email,
            isSelf: false,
            monthlyHours: row.monthly_hours ?? null
        }));
    return { agency, planners: [self, ...others] };
};

/**
 * Everything the month drill-downs need from one planner, read once for every month the page shows.
 * @param {{id: string}} planner
 * @param {{today: string, firstMonth: string, lastMonth: string, historyFrom: string, historyTo: string}} range
 */
const loadPlanner = async (planner, { today, firstMonth, lastMonth, historyFrom, historyTo, currency }) => {
    const [invoices, time, history, weddings] = await Promise.all([
        findPlannerInvoices(planner.id, currency),
        findTimeTotalsByMonth(planner.id, firstMonth, lastMonth),
        findMonthlyTime(planner.id, historyFrom, historyTo),
        findCurrentWeddingDates(planner.id)
    ]);
    return {
        ...planner,
        hours: planner.monthlyHours ?? DEFAULT_MONTHLY_HOURS,
        invoices,
        revenue: summarizeRevenue(invoices, today, BUSINESS_MONTHS),
        time,
        history,
        weddings
    };
};

/**
 * One month's drill-down: each planner's usage (hours logged against the hours they can work,
 * invoiced, collected and, this month and ahead, whether they have room), the business's totals,
 * and the signed-in planner's own hours by wedding and weddings that month. Another planner's row
 * carries totals only, never their weddings, time entries or the inputs behind their answer (D2).
 * @param {string} month - YYYY-MM.
 * @param {{thisMonth: string, planners: Array<Object>, revenue: Object, historyFrom: string, historyTo: string}} context
 */
const monthDetail = (month, { thisMonth, planners, revenue, historyFrom, historyTo }) => {
    const isPast = month < thisMonth;
    const rows = planners.map((p) => {
        const totals = p.time.filter((row) => row.month === month);
        const loggedMinutes = totals.reduce((sum, row) => sum + row.minutes, 0);
        const money = p.revenue.months.find((row) => row.month === month) ?? null;
        return {
            planner: p,
            totals,
            money,
            hours: hoursAgainstBudget({
                minutes: loggedMinutes,
                monthlyHours: p.hours,
                collected: money?.collected ?? 0,
                totals
            }),
            bandwidth: isPast
                ? null
                : assessBandwidth(
                      {
                          month,
                          thisMonth,
                          monthlyHours: p.hours,
                          loggedMinutes,
                          history: p.history,
                          weddings: p.weddings
                      },
                      THRESHOLDS
                  )
        };
    });
    const own = rows[0];
    const money = revenue.months.find((row) => row.month === month) ?? null;
    return {
        month,
        isPast,
        isFuture: month > thisMonth,
        team: rows.length > 1,
        defaultHours: rows.filter((row) => row.planner.monthlyHours === null).length,
        defaultHoursValue: DEFAULT_MONTHLY_HOURS,
        ownDefaultHours: own.planner.monthlyHours === null,
        planners: rows.map((row) => ({
            name: row.planner.name,
            isSelf: row.planner.isSelf,
            defaultHours: row.planner.monthlyHours === null,
            minutes: row.hours.minutes,
            budgetMinutes: row.hours.budgetMinutes,
            usedPct: row.hours.usedPct,
            invoiced: row.money?.invoiced ?? null,
            collected: row.money?.collected ?? null,
            verdict: row.bandwidth?.verdict ?? null,
            pct: row.bandwidth?.pct ?? null
        })),
        money,
        hours: hoursAgainstBudget({
            minutes: rows.reduce((sum, row) => sum + row.hours.minutes, 0),
            monthlyHours: rows.reduce((sum, row) => sum + row.planner.hours, 0),
            collected: money?.collected ?? 0,
            totals: rows.flatMap((row) => row.totals)
        }),
        ownWeddings: own.hours.weddings,
        weddingsInMonth: own.planner.weddings.filter((w) => w.wedding_date?.startsWith(month)),
        bandwidth: isPast
            ? null
            : assessTeamBandwidth(
                  rows.map((row) => row.bandwidth),
                  THRESHOLDS
              ),
        historyFrom,
        historyTo,
        roomPct: BANDWIDTH_ROOM_PCT,
        automatePct: BANDWIDTH_AUTOMATE_PCT
    };
};

/**
 * The business view: how the business is doing (money, sales, planner workload and the weddings at
 * risk). Read-only. Money, workload and the month drill-downs add up the planners the person may
 * monitor (findMonitoredPlanners); sales and the weddings at risk are always their own.
 */
const showBusiness = async (req, res) => {
    const user = req.session.user;
    const userId = user.id;
    const today = todayIso();
    const currency = user.invoiceCurrency ?? INVOICE_CURRENCIES[0];
    const thisMonth = today.slice(0, 7);
    // The months of the revenue table: lead conversion counts the leads that came in during them.
    const since = `${shiftMonth(thisMonth, 1 - BUSINESS_MONTHS)}-01`;
    const range = {
        today,
        firstMonth: since.slice(0, 7),
        lastMonth: shiftMonth(thisMonth, BUSINESS_MONTHS - 1),
        historyFrom: shiftMonth(thisMonth, -BANDWIDTH_HISTORY_MONTHS),
        historyTo: shiftMonth(thisMonth, -1),
        // One currency per page: the viewer's own (CLD-035).
        currency
    };
    const [{ agency, planners: monitored }, pipeline, leadsDue, risks, overdueVendor, otherCurrency] =
        await Promise.all([
            findMonitoredPlanners(user),
            findLeadPipeline(userId, since),
            countLeadsDue(userId, today),
            findWeddingRiskCounts(userId, today),
            findPlannerPaymentsDue(userId, { filter: 'overdue', today }),
            countPlannerInvoicesNotIn(userId, currency)
        ]);
    const planners = await Promise.all(monitored.map((p) => loadPlanner(p, range)));
    const team = planners.length > 1;

    const revenue = team
        ? summarizeRevenue(uniqueById(planners.flatMap((p) => p.invoices)), today, BUSINESS_MONTHS)
        : planners[0].revenue;
    const perMonth = weddingsPerMonth(uniqueById(planners.flatMap((p) => p.weddings)), thisMonth, BUSINESS_MONTHS);
    const context = { thisMonth, planners, revenue, historyFrom: range.historyFrom, historyTo: range.historyTo };
    // Every month opens in place (a <details> dropdown); ?month= opens one when the page loads.
    const openMonth = readDrillMonth(req.query.month, thisMonth, BUSINESS_MONTHS);

    // Months with nothing in them share one line (REQ-110), but never this month or one asked for.
    const canFold = (month) => month !== thisMonth && month !== openMonth;

    res.render('business', {
        title: req.t('business.title'),
        formatCurrency: (amount) => formatCurrency(amount, req.lang, currency),
        currency,
        otherCurrency,
        team,
        agencyName: team ? agency.name : null,
        revenue,
        moneyMonths: revenue.months
            .slice()
            .reverse()
            .map((row) => {
                const detail = monthDetail(row.month, context);
                const idle = row.invoiced === 0 && row.collected === 0 && detail.hours.minutes === 0;
                return { ...row, detail, quiet: idle && canFold(row.month) };
            }),
        openMonth,
        pipeline: { ...pipeline, stages: LEAD_STAGES, due: leadsDue, conversion: conversionPct(pipeline) },
        capacity: {
            months: perMonth.map((row) => ({
                ...row,
                detail: monthDetail(row.month, context),
                quiet: row.weddings === 0 && canFold(row.month)
            })),
            largest: Math.max(0, ...perMonth.map((row) => row.weddings)),
            minutes: planners.reduce(
                (sum, p) =>
                    sum + p.time.filter((row) => row.month === thisMonth).reduce((s, row) => s + row.minutes, 0),
                0
            )
        },
        atRisk: weddingRisks(
            {
                weddings: risks,
                overduePayments: countByWedding(overdueVendor),
                overdueInstallments: overdueByWedding(
                    planners[0].invoices,
                    today,
                    new Map(risks.map((w) => [w.id, w.today]))
                )
            },
            today,
            BUSINESS_SOON_DAYS
        ),
        thisMonth,
        sinceMonth: since.slice(0, 7),
        months: BUSINESS_MONTHS
    });
};

/**
 * GET /agency/team: the agency administrator's Team page (CLD-018 release 3, decision D2). One row
 * of totals per planner of the company they administer, themselves first, and a company row
 * where a wedding or invoice two planners share counts once. Only numbers and each planner's name
 * reach the page: never a wedding, lead or time entry. The company comes from the administrator's
 * own membership (requireAgencyAdmin, findAdministeredPlanners), never from the request.
 */
const showTeam = async (req, res) => {
    const user = req.session.user;
    const today = todayIso();
    const thisMonth = today.slice(0, 7);
    const since = `${shiftMonth(thisMonth, 1 - BUSINESS_MONTHS)}-01`;
    const currency = user.invoiceCurrency ?? INVOICE_CURRENCIES[0];
    const [agency, members] = await Promise.all([findAgencyForUser(user.id), findAdministeredPlanners(user.id)]);
    const loaded = await Promise.all(
        members.map(async (member) => {
            const [invoices, weddings, risks, time, pipeline] = await Promise.all([
                findPlannerInvoices(member.user_id, currency),
                findCurrentWeddingDates(member.user_id),
                findWeddingRiskCounts(member.user_id, today),
                findTimeTotalsByMonth(member.user_id, thisMonth, thisMonth),
                findLeadPipeline(member.user_id, since)
            ]);
            const minutes = time.reduce((sum, row) => sum + row.minutes, 0);
            return { member, invoices, weddings, risks, minutes, pipeline };
        })
    );
    const rowOf = (figures) => teamRow(figures, thisMonth, BUSINESS_MONTHS);
    const rows = loaded.map((p) => ({
        name: p.member.display_name || p.member.email,
        isSelf: p.member.user_id === user.id,
        ...rowOf({ ...p, revenue: summarizeRevenue(p.invoices, today, BUSINESS_MONTHS) })
    }));
    const total = rowOf({
        revenue: summarizeRevenue(uniqueById(loaded.flatMap((p) => p.invoices)), today, BUSINESS_MONTHS),
        weddings: uniqueById(loaded.flatMap((p) => p.weddings)),
        risks: uniqueById(loaded.flatMap((p) => p.risks)),
        minutes: loaded.reduce((sum, p) => sum + p.minutes, 0),
        pipeline: {
            byStage: Object.fromEntries(
                LEAD_STAGES.map((stage) => [stage, loaded.reduce((sum, p) => sum + p.pipeline.byStage[stage], 0)])
            ),
            booked: loaded.reduce((sum, p) => sum + p.pipeline.booked, 0)
        }
    });
    res.render('agency-team', {
        title: req.t('agencyTeam.title'),
        formatCurrency: (amount) => formatCurrency(amount, req.lang, currency),
        agencyName: agency?.name ?? '',
        rows,
        total,
        thisMonth,
        months: BUSINESS_MONTHS
    });
};

export { showBusiness, showTeam };
