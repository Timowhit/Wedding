import { foundingDiscountPct } from '../utils/billing.js';
import { PLANNER_PAYMENT_FILTERS } from '../constants.js';
import { countFoundingSpotsLeft } from '../models/founding.js';
import { countPlannerOverdue, findPlannerPaymentsDue } from '../models/payments.js';
import { countLeadsDue } from '../models/leads.js';
import { createClientWedding, findPlannerOverview, findPlannerWorkload } from '../models/planner.js';
import { findTimeTotals } from '../models/time.js';
import { applyWeddingTemplate, findTemplate, findTemplates } from '../models/templates.js';
import { findUserById } from '../models/users.js';
import { toSessionUser } from '../middleware/auth.js';
import { switchActiveWedding } from '../middleware/wedding.js';
import { setFlash } from '../utils/flash.js';
import { isLocalPath } from '../utils/session.js';
import { todayIso } from '../utils/today.js';
import { isUuid, readChoice, readText } from '../validators/common.js';
import { validateWedding } from '../validators/weddings.js';

const WHEN_OPTIONS = Object.freeze(['upcoming', 'past', 'archived', 'all']);
const SEARCH_MAX = 100;

const EMPTY_WEDDING = { name: '', wedding_date: '' };

const renderDashboard = async (req, res, { status = 200, weddingForm } = {}) => {
    const filters = {
        q: readText(req.query.q).slice(0, SEARCH_MAX),
        when: readChoice(req.query.when, WHEN_OPTIONS) ?? 'upcoming',
        pay: readChoice(req.query.pay, PLANNER_PAYMENT_FILTERS) ?? PLANNER_PAYMENT_FILTERS[0]
    };
    const today = todayIso();
    const userId = req.session.user.id;
    const [weddings, workload, spotsLeft, paymentsDue, overduePayments, weddingTemplates, timeTotals, leadsDue] =
        await Promise.all([
            findPlannerOverview(userId, filters, today),
            findPlannerWorkload(userId, today),
            countFoundingSpotsLeft(),
            findPlannerPaymentsDue(userId, { filter: filters.pay, today }),
            countPlannerOverdue(userId, today),
            findTemplates(userId, 'wedding'),
            findTimeTotals(userId, { month: today.slice(0, 7) }),
            countLeadsDue(userId, today)
        ]);

    res.status(status).render('planner', {
        title: req.t('planner.title'),
        weddings,
        timeThisMonth: new Map(timeTotals.map((row) => [row.wedding_id, row.minutes])),
        workload: { ...workload, overduePayments, leadsDue },
        filters,
        paymentFilters: PLANNER_PAYMENT_FILTERS,
        paymentsDue,
        whenOptions: WHEN_OPTIONS,
        spotsLeft,
        weddingTemplates,
        weddingForm: weddingForm ?? { values: EMPTY_WEDDING, errors: [] }
    });
};

const showPlannerDashboard = (req, res) => renderDashboard(req, res);

/** "Add a client wedding". The first one also claims the planner's founding number. */
const processNewClientWedding = async (req, res) => {
    const { values, data, errors } = validateWedding(req.body);
    if (errors.length > 0) return renderDashboard(req, res, { status: 400, weddingForm: { values, errors } });

    const template = isUuid(req.body?.template_id)
        ? await findTemplate(req.body.template_id, req.session.user.id)
        : null;
    const { wedding, foundingNumber } = await createClientWedding(req.session.user.id, data);
    if (template?.kind === 'wedding') {
        await applyWeddingTemplate({ id: wedding.id, wedding_date: data.weddingDate }, template.items);
    }
    // Deleted in another tab, or not theirs: the wedding is made, just without it.
    const templateMissing = Boolean(readText(req.body?.template_id)) && template?.kind !== 'wedding';
    const refreshed = await findUserById(req.session.user.id);
    if (refreshed) req.session.user = toSessionUser(refreshed);

    if (foundingNumber)
        setFlash(req, 'success', 'planner.foundingClaimed', {
            number: foundingNumber,
            pct: foundingDiscountPct(foundingNumber),
            name: wedding.name
        });
    else if (templateMissing) setFlash(req, 'info', 'planner.templateMissing', { name: wedding.name });
    else setFlash(req, 'success', 'planner.weddingCreated', { name: wedding.name });
    res.redirect('/planner');
};

/**
 * "Open" on a wedding card or a payment row: make it the active wedding, then go to its
 * dashboard, or to a vendor page when a payment row asked for one.
 */
const processOpenWedding = async (req, res, next) => {
    const wedding = isUuid(req.params.id) ? await switchActiveWedding(req, req.params.id) : null;
    if (!wedding) return next();
    const returnTo = req.body?.return_to;
    res.redirect(isLocalPath(returnTo) && returnTo.startsWith('/vendors/') ? returnTo : '/');
};

export { showPlannerDashboard, processNewClientWedding, processOpenWedding };
