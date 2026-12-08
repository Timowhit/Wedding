import { BUSINESS_MONTHS, BUSINESS_SOON_DAYS, LEAD_STAGES } from '../constants.js';
import { findPlannerInvoices } from '../models/invoices.js';
import { countLeadsDue, findLeadPipeline } from '../models/leads.js';
import { findPlannerPaymentsDue } from '../models/payments.js';
import { findWeddingRiskCounts, findWeddingsPerMonth } from '../models/planner.js';
import { findTimeTotals } from '../models/time.js';
import { conversionPct, overdueByWedding, shiftMonth, summarizeRevenue, weddingRisks } from '../utils/business.js';
import { todayIso } from '../utils/today.js';

/** How many rows each wedding id has. */
const countByWedding = (rows) => {
    const counts = new Map();
    for (const row of rows) counts.set(row.wedding_id, (counts.get(row.wedding_id) ?? 0) + 1);
    return counts;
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

    res.render('business', {
        title: req.t('business.title'),
        revenue: summarizeRevenue(invoices, today, BUSINESS_MONTHS),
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
