import {
    BANDWIDTH_AUTOMATE_PCT,
    BANDWIDTH_HISTORY_MONTHS,
    BANDWIDTH_ROOM_PCT,
    BUSINESS_MONTHS,
    BUSINESS_SOON_DAYS,
    DEFAULT_MONTHLY_HOURS,
    LEAD_STAGES
} from '../constants.js';
import { findPlannerInvoices } from '../models/invoices.js';
import { countLeadsDue, findLeadPipeline } from '../models/leads.js';
import { findPlannerPaymentsDue } from '../models/payments.js';
import { findCurrentWeddingDates, findWeddingRiskCounts, findWeddingsPerMonth } from '../models/planner.js';
import { findMonthlyTime, findTimeTotals } from '../models/time.js';
import {
    assessBandwidth,
    conversionPct,
    hoursAgainstBudget,
    overdueByWedding,
    readDrillMonth,
    shiftMonth,
    summarizeRevenue,
    weddingRisks
} from '../utils/business.js';
import { todayIso } from '../utils/today.js';

/** How many rows each wedding id has. */
const countByWedding = (rows) => {
    const counts = new Map();
    for (const row of rows) counts.set(row.wedding_id, (counts.get(row.wedding_id) ?? 0) + 1);
    return counts;
};

/**
 * One month opened from the business view's tables: the hours logged in it against the hours the
 * planner can work, and (this month and ahead) whether they have room for more weddings. Every
 * figure is the signed-in planner's own, as on the rest of the page.
 * @param {string} userId
 * @param {{month: string, thisMonth: string, monthlyHours: number|null, revenue: Object}} context
 */
const monthDetail = async (userId, { month, thisMonth, monthlyHours, revenue }) => {
    const historyFrom = shiftMonth(thisMonth, -BANDWIDTH_HISTORY_MONTHS);
    const historyTo = shiftMonth(thisMonth, -1);
    const [totals, history, weddings] = await Promise.all([
        findTimeTotals(userId, { month }),
        month < thisMonth ? [] : findMonthlyTime(userId, historyFrom, historyTo),
        findCurrentWeddingDates(userId)
    ]);
    const hours = monthlyHours ?? DEFAULT_MONTHLY_HOURS;
    const loggedMinutes = totals.reduce((sum, row) => sum + row.minutes, 0);
    const money = revenue.months.find((row) => row.month === month) ?? null;
    return {
        month,
        isPast: month < thisMonth,
        isFuture: month > thisMonth,
        monthlyHours: hours,
        defaultHours: monthlyHours === null,
        money,
        hours: hoursAgainstBudget({
            minutes: loggedMinutes,
            monthlyHours: hours,
            collected: money?.collected ?? 0,
            totals
        }),
        weddingsInMonth: weddings.filter((w) => w.wedding_date?.startsWith(month)),
        bandwidth:
            month < thisMonth
                ? null
                : assessBandwidth(
                      { month, thisMonth, monthlyHours: hours, loggedMinutes, history, weddings },
                      { roomPct: BANDWIDTH_ROOM_PCT, automatePct: BANDWIDTH_AUTOMATE_PCT }
                  ),
        historyFrom,
        historyTo,
        roomPct: BANDWIDTH_ROOM_PCT,
        automatePct: BANDWIDTH_AUTOMATE_PCT
    };
};

/**
 * The business view: how the signed-in planner's business is doing (money, sales, capacity and
 * the weddings at risk). Read-only, and every figure is their own: their invoices, their leads,
 * their time and the weddings they belong to.
 */
const showBusiness = async (req, res) => {
    const userId = req.session.user.id;
    const today = todayIso();
    const thisMonth = today.slice(0, 7);
    // The months of the revenue table: lead conversion counts the leads that came in during them.
    const since = `${shiftMonth(thisMonth, 1 - BUSINESS_MONTHS)}-01`;
    const [invoices, pipeline, leadsDue, perMonth, time, risks, overdueVendor] = await Promise.all([
        findPlannerInvoices(userId),
        findLeadPipeline(userId, since),
        countLeadsDue(userId, today),
        findWeddingsPerMonth(userId, thisMonth, BUSINESS_MONTHS),
        findTimeTotals(userId, { month: thisMonth }),
        findWeddingRiskCounts(userId, today),
        findPlannerPaymentsDue(userId, { filter: 'overdue', today })
    ]);

    const revenue = summarizeRevenue(invoices, today, BUSINESS_MONTHS);
    // ?month= opens one month's drill-down under its row; a month the page does not show opens nothing.
    const month = readDrillMonth(req.query.month, thisMonth, BUSINESS_MONTHS);
    const detail = month
        ? await monthDetail(userId, { month, thisMonth, monthlyHours: req.session.user.monthlyHours, revenue })
        : null;

    res.render('business', {
        title: req.t('business.title'),
        revenue,
        detail,
        pipeline: { ...pipeline, stages: LEAD_STAGES, due: leadsDue, conversion: conversionPct(pipeline) },
        capacity: {
            months: perMonth,
            largest: Math.max(0, ...perMonth.map((row) => row.weddings)),
            minutes: time.reduce((sum, row) => sum + row.minutes, 0)
        },
        atRisk: weddingRisks(
            {
                weddings: risks,
                overduePayments: countByWedding(overdueVendor),
                overdueInstallments: overdueByWedding(invoices, today)
            },
            today,
            BUSINESS_SOON_DAYS
        ),
        thisMonth,
        sinceMonth: since.slice(0, 7),
        months: BUSINESS_MONTHS
    });
};

export { showBusiness };
