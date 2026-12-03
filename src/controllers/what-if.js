import { findBudgetCategories, setCategoryPlans } from '../models/budget.js';
import { findGuestStats } from '../models/guests.js';
import { findMoneySummary, whatIfTotals } from '../models/payments.js';
import { setFlash } from '../utils/flash.js';
import { planField, validateWhatIf } from '../validators/what-if.js';
import { BUDGET_CATEGORIES } from '../constants.js';

const labelFor = (req) => (value) => (BUDGET_CATEGORIES.includes(value) ? req.t(`budgetCategory.${value}`) : value);

/** The page, with totals only when every number is valid. */
const renderWhatIf = async (req, res, { status = 200, input, categories }) => {
    const [money, guestStats] = await Promise.all([findMoneySummary(req.wedding.id), findGuestStats(req.wedding.id)]);
    const ids = categories.map((category) => category.id);
    const { values, data, errors } = validateWhatIf(input, ids, {
        defaults: {
            plans: Object.fromEntries(
                categories.map((category) => [category.id, category.planned === null ? '' : String(category.planned)])
            ),
            // Everyone on the list who hasn't declined: the number most plans start from.
            guests: String(guestStats.total - guestStats.declined)
        }
    });
    const label = labelFor(req);
    // The error summary names each field in words: a category by its name, not by its id.
    const fieldLabels = new Map([
        ['guests', req.t('whatIf.guests')],
        ['per_guest', req.t('whatIf.perGuest')],
        ...categories.map((category) => [planField(category.id), label(category.value)])
    ]);
    res.status(errors.length > 0 ? 400 : status).render('budget-what-if', {
        title: req.t('whatIf.title'),
        categories: categories.map((category) => ({
            id: category.id,
            label: label(category.value),
            field: planField(category.id)
        })),
        values,
        errors: errors.map((error) => ({ ...error, label: fieldLabels.get(error.field) })),
        totals:
            errors.length > 0
                ? null
                : whatIfTotals({ ...data, savedPlans: categories.map((category) => category.planned) }),
        tried: data,
        limit: money.limit,
        committed: money.committed
    });
};

/** GET /budget/what-if: tries numbers without saving anything. */
const showWhatIf = async (req, res) =>
    renderWhatIf(req, res, { input: req.query, categories: await findBudgetCategories(req.wedding.id) });

/** POST /budget/what-if: keeps the tried category plans (the guest numbers are only for trying). */
const processWhatIf = async (req, res) => {
    const categories = await findBudgetCategories(req.wedding.id);
    const ids = categories.map((category) => category.id);
    const { data, errors } = validateWhatIf(req.body, ids);
    if (errors.length > 0) return renderWhatIf(req, res, { status: 400, input: req.body, categories });
    // Only the plans the form sent: a category added since the page was opened keeps its plan.
    const sent = data.plans.filter((plan) => req.body?.[planField(plan.id)] !== undefined);
    await setCategoryPlans(req.wedding.id, sent);
    setFlash(req, 'success', 'whatIf.saved');
    res.redirect('/budget');
};

export { showWhatIf, processWhatIf };
