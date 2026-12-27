import { AUTOMATION_LIMIT, AUTOMATION_TEXT_MAX, AUTOMATION_TRIGGERS, VENDOR_CATEGORIES } from '../constants.js';
import {
    addStarterAutomations,
    createAutomation,
    deleteAutomation,
    findAutomation,
    findAutomations,
    findRecentRuns,
    findRepeatableDecisions,
    findRulesToRun,
    runRule,
    setAutomationEnabled,
    updateAutomation
} from '../models/automations.js';
import { findDefaultTemplate, findTemplates } from '../models/templates.js';
import { findVendorTaskPrefs } from '../models/users.js';
import { isEmailConfigured } from '../services/email.js';
import { isStripeConfigured } from '../services/stripe.js';
import { fitText, suggestedAutomationName } from '../utils/automation-name.js';
import { availableStarters } from '../utils/automation-starters.js';
import { hasFeature, planAccess } from '../utils/billing.js';
import { builtInAutomations } from '../utils/built-in-automations.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { weddingToday } from '../utils/today.js';
import { validateAutomation } from '../validators/automations.js';
import { isUuid, readText } from '../validators/common.js';

const EMPTY_FORM = Object.freeze({
    name: '',
    trigger: AUTOMATION_TRIGGERS[0],
    category: '',
    title_contains: '',
    template_id: ''
});

const formLocals = { triggers: AUTOMATION_TRIGGERS, categories: VENDOR_CATEGORIES, textMax: AUTOMATION_TEXT_MAX };

/** A stored automation as the edit form's values. */
const formValues = (automation) => ({
    name: automation.name,
    trigger: automation.trigger,
    category: automation.trigger === 'vendor_booked' ? (automation.filter_value ?? '') : '',
    title_contains: automation.trigger === 'decision_approved' ? (automation.filter_value ?? '') : '',
    template_id: automation.template_id
});

const checklistTemplates = (req) => findTemplates(req.session.user.id, 'checklist');

/** What the "already runs by itself" card shows: the same for every planner, whatever their plan. */
const builtInLocals = async (req, res) => {
    const userId = req.session.user.id;
    const [vendorTaskPrefs, defaultTemplate] = await Promise.all([
        findVendorTaskPrefs(userId),
        findDefaultTemplate(userId)
    ]);
    return {
        builtIns: builtInAutomations(req.t, req.session.user, {
            vendorTaskPrefs,
            defaultTemplateName: defaultTemplate?.name,
            isVendor: res.locals.isVendor === true
        }),
        emailEnabled: isEmailConfigured()
    };
};

const renderAutomations = async (req, res, { status = 200, form } = {}) => {
    const userId = req.session.user.id;
    const [automations, templates, runs, builtIn] = await Promise.all([
        findAutomations(userId),
        checklistTemplates(req),
        findRecentRuns(userId),
        builtInLocals(req, res)
    ]);
    res.status(status).render('automations', {
        title: req.t('automations.title'),
        hasRules: true,
        ...formLocals,
        ...builtIn,
        automations,
        starters: availableStarters(req.t, automations),
        templates,
        runs,
        limit: AUTOMATION_LIMIT,
        atLimit: automations.length >= AUTOMATION_LIMIT,
        form: form ?? { values: EMPTY_FORM, errors: [] }
    });
};

const renderEdit = async (req, res, automation, { status = 200, form } = {}) => {
    res.status(status).render('automation', {
        title: automation.name,
        ...formLocals,
        automation,
        templates: await checklistTemplates(req),
        form: form ?? { values: formValues(automation), errors: [] }
    });
};

/** The planner's own automation named in the URL, or null (then the route answers 404). */
const ownAutomation = (req) =>
    isUuid(req.params.id) ? findAutomation(req.params.id, req.session.user.id) : Promise.resolve(null);

/** What to save: the form's data, with a suggested name when it was left empty. */
const namedRule = (req, data, templates) => ({
    ...data,
    name:
        data.name ??
        suggestedAutomationName(req.t, {
            ...data,
            templateName: templates.find((template) => template.id === data.templateId).name
        })
});

/**
 * GET /automations. `?decision=<id>` (the "Do this every time" link on Decisions, REQ-106) opens
 * the form filled in from that decision; an id that is not one of theirs to repeat is ignored.
 * A planner whose live plan has no automations (Solo) sees only what already runs by itself
 * (REQ-113). One whose plan ended still reads their rules, as requireFeature allows elsewhere.
 */
const showAutomations = async (req, res) => {
    if (req.planAccess.canWrite && !hasFeature(req.planAccess, 'automations')) {
        const title = req.t('automations.title');
        return res.render('automations', { title, hasRules: false, ...(await builtInLocals(req, res)) });
    }
    const decisionId = readText(req.query.decision);
    const [decision] = isUuid(decisionId) ? await findRepeatableDecisions(req.session.user.id, { decisionId }) : [];
    if (!decision) return renderAutomations(req, res);
    const title = fitText(decision.title);
    const values = {
        ...EMPTY_FORM,
        name: title,
        trigger: 'decision_approved',
        title_contains: title,
        template_id: decision.template_id
    };
    return renderAutomations(req, res, { form: { values, errors: [], fromDecision: decision.title } });
};

/** POST /automations */
const processNewAutomation = async (req, res) => {
    const templates = await checklistTemplates(req);
    const { values, data, errors } = validateAutomation(
        req.body,
        templates.map((template) => template.id)
    );
    if (errors.length > 0) return renderAutomations(req, res, { status: 400, form: { values, errors } });
    const rule = namedRule(req, data, templates);
    if (!(await createAutomation(req.session.user.id, rule))) {
        // The only way past a valid form: the limit was reached (perhaps by a second tab).
        return renderAutomations(req, res, {
            status: 400,
            form: { values, errors: [{ field: 'name', key: 'automations.limit', vars: { count: AUTOMATION_LIMIT } }] }
        });
    }
    setFlash(req, 'success', 'automations.added', { name: rule.name });
    res.redirect('/automations');
};

/** POST /automations/ready-made: turns on the one named by `starter`, or every one left (`all`). */
const processStarterAutomations = async (req, res) => {
    const userId = req.session.user.id;
    const available = availableStarters(req.t, await findAutomations(userId));
    const wanted = readText(req.body?.starter);
    const added = await addStarterAutomations(
        userId,
        available.filter(({ id }) => wanted === 'all' || wanted === id)
    );
    if (added.length === 0) setFlash(req, 'info', 'automationStarter.nothingAdded');
    else if (added.length === 1) setFlash(req, 'success', 'automations.turnedOn', { name: added[0] });
    else setFlash(req, 'success', 'automationStarter.addedAll', { count: added.length });
    res.redirect('/automations');
};

/** GET /automations/:id */
const showEditAutomation = async (req, res, next) => {
    const automation = await ownAutomation(req);
    if (!automation) return next();
    return renderEdit(req, res, automation);
};

/** POST /automations/:id/edit */
const processEditAutomation = async (req, res, next) => {
    const automation = await ownAutomation(req);
    if (!automation) return next();
    const templates = await checklistTemplates(req);
    const { values, data, errors } = validateAutomation(
        req.body,
        templates.map((template) => template.id)
    );
    if (errors.length > 0) return renderEdit(req, res, automation, { status: 400, form: { values, errors } });
    const rule = namedRule(req, data, templates);
    if (!(await updateAutomation(automation.id, req.session.user.id, rule))) return next();
    setFlash(req, 'success', 'automations.saved', { name: rule.name });
    res.redirect('/automations');
};

/** POST /automations/:id/toggle: turns it on or off (the form says which). */
const processToggleAutomation = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const updated = await setAutomationEnabled(req.params.id, req.session.user.id, req.body?.enabled === 'on');
    if (!updated) return next();
    setFlash(req, 'success', updated.enabled ? 'automations.turnedOn' : 'automations.turnedOff', {
        name: updated.name
    });
    res.redirect('/automations');
};

/** POST /automations/:id/delete */
const processDeleteAutomation = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteAutomation(req.params.id, req.session.user.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'automations.deleted', { name });
    res.redirect('/automations');
};

/**
 * Runs the planners' automations for something that just happened in the active wedding: a
 * vendor booked or a decision approved. Only in a planner's client wedding before its day, only
 * rules of the wedding's owners and editors whose plan includes automations, each at most once
 * per vendor or decision. A rule that fails is recorded and skipped; it never undoes the change.
 * @param {import('express').Request} req - With the active wedding.
 * @param {import('pg').PoolClient} client - Inside the transaction of the change, or one of its own.
 * @param {'vendor_booked'|'decision_approved'} trigger
 * @param {{id: string, filterText: string}} subject - The vendor (filterText: its category) or the decision (its title).
 * @returns {Promise<{added: number, failedForMe: boolean}>} Tasks added by all rules, and whether
 *   a rule of the person making the change failed (they are told; nobody else is).
 */
const runAutomations = async (req, client, trigger, subject) => {
    const outcome = { added: 0, failedForMe: false };
    const wedding = req.wedding;
    if (!wedding?.planner_managed) return outcome;
    const weddingIso = toIsoDate(wedding.wedding_date);
    if (weddingIso && weddingIso < weddingToday(req.wedding)) return outcome;

    const configured = isStripeConfigured();
    const rules = await findRulesToRun(client, trigger, wedding.id, subject.filterText);
    for (const rule of rules) {
        if (!hasFeature(planAccess(rule.owner, { configured }), 'automations')) continue;
        const result = await runRule(client, rule, wedding, subject.id);
        outcome.added += result.added;
        if (result.status === 'failed' && rule.user_id === req.session.user.id) outcome.failedForMe = true;
    }
    return outcome;
};

export {
    processStarterAutomations,
    showAutomations,
    processNewAutomation,
    showEditAutomation,
    processEditAutomation,
    processToggleAutomation,
    processDeleteAutomation,
    runAutomations
};
