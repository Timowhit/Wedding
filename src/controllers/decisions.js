import {
    answerDecision,
    markApprovalTasksAdded,
    createDecision,
    deleteDecision,
    findDecision,
    findDecisions,
    reopenDecision,
    updateDecision
} from '../models/decisions.js';
import { runAutomations } from './automations.js';
import { findRepeatableDecisions } from '../models/automations.js';
import { withTransaction } from '../models/db.js';
import { applyChecklistTemplate, findAskerTemplate, findTemplates } from '../models/templates.js';
import { sendInBackground } from '../services/email.js';
import { notifyDecisionAnswered } from '../services/notifications.js';
import { hasFeature } from '../utils/billing.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { weddingToday } from '../utils/today.js';
import { isUuid } from '../validators/common.js';
import { validateAnswer, validateDecision } from '../validators/decisions.js';

const EMPTY_DECISION = { title: '', details: '', due_date: '', on_approve_template_id: '' };

/**
 * The checklist templates the asker can have added when a decision is approved (CLD-073): their
 * own, plus the one a decision already has (another asker may have chosen it). Only planner
 * weddings have the trigger.
 */
const templateOptions = async (req, decision = null) => {
    if (!req.wedding.planner_managed) return [];
    const own = (await findTemplates(req.session.user.id, 'checklist')).map(({ id, name }) => ({ id, name }));
    const current = decision?.on_approve_template_id;
    if (current && !own.some((template) => template.id === current)) {
        own.push({ id: current, name: decision.on_approve_template_name });
    }
    return own;
};

/**
 * The decisions whose used template the planner may turn into an automation (REQ-106): none for
 * anyone who could not open Automations and add one.
 */
const repeatableIds = async (req, res) => {
    if (!res.locals.canAskDecisions || !req.session.user.isPlanner) return new Set();
    if (!hasFeature(req.planAccess, 'automations')) return new Set();
    const found = await findRepeatableDecisions(req.session.user.id, { weddingId: req.wedding.id });
    return new Set(found.map((decision) => decision.id));
};

const renderDecisions = async (req, res, { status = 200, decisionForm, answerForm } = {}) => {
    const decisions = await findDecisions(req.wedding.id);
    res.status(status).render('decisions', {
        title: req.t('decisions.title'),
        decisions,
        repeatable: await repeatableIds(req, res),
        taskTemplates: res.locals.canAskDecisions ? await templateOptions(req) : [],
        today: weddingToday(req.wedding),
        decisionForm: decisionForm ?? { values: EMPTY_DECISION, errors: [] },
        // The answer form with errors belongs to one decision; the others render clean.
        answerForm: answerForm ?? { id: null, values: { status: '', comment: '' }, errors: [] }
    });
};

const renderEditDecision = async (req, res, { status = 200, decision, values, errors = [] }) =>
    res.status(status).render('edit-decision', {
        title: req.t('decisions.editTitle'),
        formAction: `/decisions/${decision.id}/edit`,
        taskTemplates: await templateOptions(req, decision),
        values,
        errors
    });

const showDecisions = (req, res) => renderDecisions(req, res);

const processNewDecision = async (req, res) => {
    const templateIds = (await templateOptions(req)).map((template) => template.id);
    const { values, data, errors } = validateDecision(req.body, templateIds);
    if (errors.length > 0) return renderDecisions(req, res, { status: 400, decisionForm: { values, errors } });

    const decision = await createDecision(req.wedding.id, req.session.user.id, data);
    setFlash(req, 'success', 'decisions.created', { title: decision.title });
    res.redirect('/decisions');
};

const showEditDecision = async (req, res, next) => {
    const decision = isUuid(req.params.id) ? await findDecision(req.params.id, req.wedding.id) : null;
    if (!decision) return next();
    renderEditDecision(req, res, {
        decision,
        values: {
            title: decision.title,
            details: decision.details ?? '',
            due_date: toIsoDate(decision.due_date),
            on_approve_template_id: decision.on_approve_template_id ?? ''
        }
    });
};

const processEditDecision = async (req, res, next) => {
    const decision = isUuid(req.params.id) ? await findDecision(req.params.id, req.wedding.id) : null;
    if (!decision) return next();
    const templateIds = (await templateOptions(req, decision)).map((template) => template.id);
    const { values, data, errors } = validateDecision(req.body, templateIds);
    if (errors.length > 0) return renderEditDecision(req, res, { status: 400, decision, values, errors });

    const updated = await updateDecision(req.params.id, req.wedding.id, data);
    if (!updated) return next();
    setFlash(req, 'success', 'decisions.saved', { title: updated.title });
    res.redirect('/decisions');
};

/**
 * When a planner wedding's decision is approved for the first time, adds the checklist template
 * chosen for it (CLD-073), dated from the wedding's day. A template deleted since, or no longer in
 * the asking side's library, adds nothing and never blocks the approval.
 * @returns {Promise<{count: number, template: string}|null>} The tasks added, or null when none were due.
 */
const addApprovalTasks = async (wedding, answered, client) => {
    if (answered.status !== 'approved' || !wedding.planner_managed) return null;
    if (!answered.on_approve_template_id || answered.on_approve_applied_at) return null;
    const template = await findAskerTemplate(answered.on_approve_template_id, wedding.id, client);
    if (!template) return null;
    const { added } = await applyChecklistTemplate(wedding, template.items, client);
    await markApprovalTasksAdded(answered.id, wedding.id, client);
    return { count: added, template: template.name };
};

const processAnswer = async (req, res, next) => {
    const decision = isUuid(req.params.id) ? await findDecision(req.params.id, req.wedding.id) : null;
    if (!decision) return next();

    const { values, data, errors } = validateAnswer(req.body);
    if (errors.length > 0) {
        return renderDecisions(req, res, { status: 400, answerForm: { id: decision.id, values, errors } });
    }
    // The answer and the tasks it adds are saved together: if adding them fails, so does the answer.
    const outcome = await withTransaction(async (client) => {
        const answered = await answerDecision(decision.id, req.wedding.id, req.session.user.id, data, client);
        if (!answered) return null;
        const tasksAdded = await addApprovalTasks(req.wedding, answered, client);
        // The planners' own rules run after the decision's own template, each in a savepoint:
        // a failing rule is recorded and skipped, never undoing the answer.
        const automations =
            answered.status === 'approved'
                ? await runAutomations(req, client, 'decision_approved', {
                      id: decision.id,
                      filterText: decision.title
                  })
                : null;
        return { tasksAdded, automationFailed: automations?.failedForMe === true };
    });
    if (!outcome) {
        setFlash(req, 'error', 'decisions.alreadyApproved', { title: decision.title });
        return res.redirect('/decisions');
    }
    const answerer = { id: req.session.user.id, name: req.session.user.name };
    const wedding = { id: req.wedding.id, name: req.wedding.name };
    const answer = { ...data, tasksAdded: outcome.tasksAdded };
    sendInBackground(() => notifyDecisionAnswered(wedding, decision, answer, answerer));
    if (outcome.automationFailed) setFlash(req, 'error', 'automations.failedAfterSave', { name: decision.title });
    else
        setFlash(req, 'success', data.status === 'approved' ? 'decisions.approved' : 'decisions.sentBack', {
            title: decision.title
        });
    res.redirect('/decisions');
};

const processReopen = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await reopenDecision(req.params.id, req.wedding.id))) return next();
    setFlash(req, 'success', 'decisions.reopened');
    res.redirect('/decisions');
};

const processDeleteDecision = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteDecision(req.params.id, req.wedding.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'decisions.deleted', { name });
    res.redirect('/decisions');
};

export {
    showDecisions,
    processNewDecision,
    showEditDecision,
    processEditDecision,
    processAnswer,
    processReopen,
    processDeleteDecision
};
