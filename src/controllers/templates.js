import { noteActivity } from '../middleware/activity.js';
import {
    MAX_TEMPLATE_ITEMS,
    MAX_TEMPLATES_PER_USER,
    SPARE_TEMPLATE_ROWS,
    TASK_CATEGORIES,
    TEMPLATE_DAYS_MAX
} from '../constants.js';
import { findBudgetCategories } from '../models/budget.js';
import { findCustomFields } from '../models/custom-fields.js';
import { findVendors } from '../models/vendors.js';
import { findTasks } from '../models/checklist.js';
import { PG_ERRORS, withTransaction } from '../models/db.js';
import { findScheduleItems } from '../models/schedule.js';
import {
    addScheduleItems,
    applyChecklistTemplate,
    applyWeddingTemplate,
    countTemplates,
    createChecklistTemplate,
    deleteTemplate,
    findDefaultTemplate,
    findTemplate,
    findTemplates,
    renameTemplate,
    setDefaultTemplate,
    saveTemplate,
    updateChecklistTemplate
} from '../models/templates.js';
import { actorOf } from '../utils/actor.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { toIsoDate } from '../utils/format.js';
import { isUuid, readText } from '../validators/common.js';
import {
    MAX_TEMPLATE_ROWS,
    checklistItemsFrom,
    normaliseChecklistItems,
    normaliseScheduleItems,
    scheduleItemsFrom,
    validateChecklistTemplate,
    validateTemplateName,
    weddingTemplateFrom,
    weddingTemplateSize
} from '../validators/templates.js';
import { renderChecklist } from './checklist.js';
import { renderSchedule } from './schedule.js';

/** Per kind: the page it lives on, how to re-render that page, and how to read the wedding's items. */
const KINDS = Object.freeze({
    checklist: {
        page: '/checklist',
        render: renderChecklist,
        itemsFrom: async (wedding) =>
            checklistItemsFrom(await findTasks(wedding.id), toIsoDate(wedding.wedding_date) || null)
    },
    schedule: {
        page: '/schedule',
        render: renderSchedule,
        itemsFrom: async (wedding) => scheduleItemsFrom(await findScheduleItems(wedding.id))
    }
});

/** POST /checklist/template and /schedule/template: save the active wedding's list. */
const processSaveTemplate = (kind) => async (req, res) => {
    const { page, render, itemsFrom } = KINDS[kind];
    const { values, data, errors } = validateTemplateName(req.body);
    if (errors.length > 0) return render(req, res, { status: 400, templateForm: { values, errors } });

    const userId = req.session.user.id;
    const items = await itemsFrom(req.wedding);
    const existing = (await findTemplates(userId, kind)).some((template) => template.name === data.name);
    if (items.length === 0) {
        setFlash(req, 'error', 'templates.nothingToSave');
    } else if (items.length > MAX_TEMPLATE_ITEMS) {
        setFlash(req, 'error', 'templates.tooManyItems', { max: MAX_TEMPLATE_ITEMS });
    } else if (!existing && (await countTemplates(userId)) >= MAX_TEMPLATES_PER_USER) {
        setFlash(req, 'error', 'templates.limit', { max: MAX_TEMPLATES_PER_USER });
    } else {
        const { replaced } = await saveTemplate(userId, kind, data.name, items);
        setFlash(req, 'success', replaced ? 'templates.replaced' : 'templates.saved', { name: data.name });
    }
    res.redirect(backTo(req, page));
};

/** POST /checklist/from-template and /schedule/from-template: add a template's items to the active wedding. */
const processApplyTemplate = (kind) => async (req, res, next) => {
    const template = isUuid(req.body?.template_id)
        ? await findTemplate(req.body.template_id, req.session.user.id)
        : null;
    if (!template || template.kind !== kind) return next();

    if (kind === 'checklist') {
        const { added, skipped, needsDate } = await withTransaction((client) =>
            applyChecklistTemplate(req.wedding, template.items, client)
        );
        const key = needsDate
            ? 'templates.appliedNoDate'
            : skipped > 0
              ? 'templates.appliedSkipped'
              : added === 1
                ? 'templates.appliedOne'
                : 'templates.applied';
        setFlash(req, 'success', key, { count: added, skipped, name: template.name });
    } else {
        const added = await addScheduleItems(req.wedding.id, normaliseScheduleItems(template.items));
        const key = added === 1 ? 'templates.appliedScheduleOne' : 'templates.appliedSchedule';
        setFlash(req, 'success', key, { count: added, name: template.name });
    }
    res.redirect(backTo(req, KINDS[kind].page));
};

const renderTemplates = async (req, res, { status = 200, renameForm, weddingForm } = {}) => {
    const templates = await findTemplates(req.session.user.id);
    res.status(status).render('templates', {
        title: req.t('templates.title'),
        groups: ['wedding', ...Object.keys(KINDS)].map((kind) => ({
            kind,
            templates: templates.filter((t) => t.kind === kind)
        })),
        renameForm: renameForm ?? null,
        weddingForm: weddingForm ?? { values: { name: '' }, errors: [] }
    });
};

/** Everything a whole-wedding template keeps, read from a wedding. */
const weddingItemsFrom = async (wedding) => {
    const [tasks, schedule, categories, vendors, fields] = await Promise.all([
        findTasks(wedding.id),
        findScheduleItems(wedding.id),
        findBudgetCategories(wedding.id),
        findVendors(wedding.id),
        findCustomFields(wedding.id)
    ]);
    return weddingTemplateFrom({
        tasks,
        weddingIso: toIsoDate(wedding.wedding_date) || null,
        schedule,
        categories,
        vendors,
        fields
    });
};

/** POST /templates/wedding: saves the active wedding as a whole-wedding template. */
const processSaveWeddingTemplate = async (req, res) => {
    const { values, data, errors } = validateTemplateName(req.body);
    if (errors.length > 0) return renderTemplates(req, res, { status: 400, weddingForm: { values, errors } });
    const userId = req.session.user.id;
    const items = await weddingItemsFrom(req.wedding);
    const existing = (await findTemplates(userId, 'wedding')).some((template) => template.name === data.name);
    if (weddingTemplateSize(items) === 0) {
        setFlash(req, 'error', 'templates.nothingToSave');
    } else if (!existing && (await countTemplates(userId)) >= MAX_TEMPLATES_PER_USER) {
        setFlash(req, 'error', 'templates.limit', { max: MAX_TEMPLATES_PER_USER });
    } else {
        const { replaced } = await saveTemplate(userId, 'wedding', data.name, items);
        setFlash(req, 'success', replaced ? 'templates.replaced' : 'templates.saved', { name: data.name });
    }
    res.redirect('/templates');
};

/** POST /templates/:id/apply: adds one of the person's whole-wedding templates to the active wedding. */
const processApplyWeddingTemplate = async (req, res, next) => {
    const template = isUuid(req.params.id) ? await findTemplate(req.params.id, req.session.user.id) : null;
    if (!template || template.kind !== 'wedding') return next();
    await applyWeddingTemplate(req.wedding, template.items, actorOf(req));
    // Its message names the template section, which is personal: the wedding's log says it here.
    noteActivity(req, 'dashboard.templateApplied', { name: template.name });
    setFlash(req, 'success', 'templates.appliedWedding', { name: template.name, wedding: req.wedding.name });
    res.redirect('/');
};

/**
 * POST /templates/:id/default: makes a whole-wedding template the planner's default for new client
 * weddings (`default=on`), or stops it being the default (`default=off`).
 */
const processDefaultTemplate = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const userId = req.session.user.id;
    const template = await findTemplate(req.params.id, userId);
    if (!template || template.kind !== 'wedding') return next();
    const on = req.body?.default === 'on';
    if (on) await setDefaultTemplate(userId, template.id);
    // Only clears it while this template is the default, so a stale page can't clear another one.
    else if ((await findDefaultTemplate(userId))?.id === template.id) await setDefaultTemplate(userId, null);
    setFlash(req, 'success', on ? 'templates.defaultSet' : 'templates.defaultCleared', { name: template.name });
    res.redirect('/templates');
};

/**
 * The whole-wedding template a new client wedding starts from: the one picked on the form, or the
 * planner's default when the form sent no choice at all (an empty choice means "an empty wedding").
 * @param {import('express').Request} req
 * @returns {Promise<{template: {id: string, kind: string, name: string, items: unknown}|null, missing: boolean}>}
 *   missing: a template was picked but is gone or not theirs (the wedding is made without it).
 */
const chosenWeddingTemplate = async (req) => {
    const userId = req.session.user.id;
    const picked = req.body?.template_id;
    if (picked === undefined) return { template: await findDefaultTemplate(userId), missing: false };
    const found = isUuid(picked) ? await findTemplate(picked, userId) : null;
    const template = found?.kind === 'wedding' ? found : null;
    return { template, missing: !template && typeof picked === 'string' && picked.trim() !== '' };
};

/** GET /templates: the person's templates, by kind. */
const showTemplates = (req, res) => renderTemplates(req, res);

const blankRow = () => ({ text: '', category: 'Other', days: '', was: '' });
const spareRows = () => Array.from({ length: SPARE_TEMPLATE_ROWS }, blankRow);
const ROW_FIELD = /^q(\d+)_/;

const renderChecklistEditor = (req, res, { status = 200, id = null, values, errors = [], focus = null }) =>
    res.status(status).render('edit-template', {
        title: req.t(id ? 'templates.editTitle' : 'templates.newTitle'),
        id,
        values: { ...values, rows: values.rows.length > 0 ? values.rows : spareRows() },
        // An error in a row names the task it is in.
        errors: errors.map((error) => {
            const row = ROW_FIELD.exec(error.field);
            return row ? { ...error, label: req.t('templates.taskN', { n: Number(row[1]) + 1 }) } : error;
        }),
        categories: TASK_CATEGORIES,
        maxRows: MAX_TEMPLATE_ROWS,
        daysMax: TEMPLATE_DAYS_MAX,
        focus
    });

/** GET /templates/new: write a checklist template without a wedding (REQ-103). */
const showNewTemplate = (req, res) => renderChecklistEditor(req, res, { values: { name: '', rows: spareRows() } });

const loadChecklistTemplate = async (req) => {
    const template = isUuid(req.params.id) ? await findTemplate(req.params.id, req.session.user.id) : null;
    return template?.kind === 'checklist' ? template : null;
};

/** GET /templates/:id/edit: the tasks inside one of the person's checklist templates. */
const showEditTemplate = async (req, res, next) => {
    const template = await loadChecklistTemplate(req);
    if (!template) return next();
    const rows = normaliseChecklistItems(template.items).map((item) => ({
        text: item.text,
        category: item.category,
        days: item.daysBefore === null ? '' : String(item.daysBefore),
        was: item.text
    }));
    renderChecklistEditor(req, res, {
        id: template.id,
        values: { name: template.name, rows: [...rows, ...spareRows()] }
    });
};

const ROW_ACTION = /^(add|remove):(\d{1,3})$/;

/**
 * A task's −/+ pill without JavaScript posts the form with row_action, like the questionnaire
 * builder: show the form again with the row added or removed, saving nothing.
 */
const changeTemplateRows = (req, res, id = null) => {
    const { values } = validateChecklistTemplate(req.body);
    const rows = [...values.rows];
    const [, action, at] = ROW_ACTION.exec(readText(req.body.row_action)) ?? [];
    const index = Number(at);
    let focus = null;
    if (action === 'add' && index < rows.length && rows.length < MAX_TEMPLATE_ROWS) {
        rows.splice(index + 1, 0, blankRow());
        focus = index + 1;
    } else if (action === 'remove' && index < rows.length && rows.length > 1) {
        rows.splice(index, 1);
    }
    renderChecklistEditor(req, res, { id, values: { ...values, rows }, focus });
};

/** Saves the editor through `save`, or shows it again with what is wrong. */
const saveChecklistEditor = async (req, res, { id = null, stored = [], save }) => {
    const { values, data, errors } = validateChecklistTemplate(req.body, stored);
    if (errors.length === 0) {
        try {
            return await save(data);
        } catch (error) {
            if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
            errors.push({ field: 'name', key: 'templates.nameTaken' });
        }
    }
    renderChecklistEditor(req, res, { status: 400, id, values, errors });
};

/** POST /templates/new */
const processNewTemplate = async (req, res) => {
    if (req.body?.row_action) return changeTemplateRows(req, res);
    await saveChecklistEditor(req, res, {
        save: async (data) => {
            if (await createChecklistTemplate(req.session.user.id, data))
                setFlash(req, 'success', 'templates.saved', { name: data.name });
            else setFlash(req, 'error', 'templates.limit', { max: MAX_TEMPLATES_PER_USER });
            res.redirect('/templates');
        }
    });
};

/** POST /templates/:id/edit: weddings that already have the tasks keep them as they are. */
const processEditTemplate = async (req, res, next) => {
    const template = await loadChecklistTemplate(req);
    if (!template) return next();
    if (req.body?.row_action) return changeTemplateRows(req, res, template.id);
    await saveChecklistEditor(req, res, {
        id: template.id,
        stored: normaliseChecklistItems(template.items),
        save: async (data) => {
            if (!(await updateChecklistTemplate(template.id, req.session.user.id, data))) return next();
            setFlash(req, 'success', 'templates.updated', { name: data.name });
            res.redirect('/templates');
        }
    });
};

const processRenameTemplate = async (req, res, next) => {
    const template = isUuid(req.params.id) ? await findTemplate(req.params.id, req.session.user.id) : null;
    if (!template) return next();
    const { values, data, errors } = validateTemplateName(req.body);
    if (errors.length > 0)
        return renderTemplates(req, res, { status: 400, renameForm: { id: template.id, values, errors } });
    try {
        await renameTemplate(template.id, req.session.user.id, data.name);
    } catch (error) {
        if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
        return renderTemplates(req, res, {
            status: 400,
            renameForm: { id: template.id, values, errors: [{ field: 'name', key: 'templates.nameTaken' }] }
        });
    }
    setFlash(req, 'success', 'templates.renamed', { name: data.name });
    res.redirect('/templates');
};

const processDeleteTemplate = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteTemplate(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'templates.deleted');
    res.redirect('/templates');
};

export {
    showNewTemplate,
    processNewTemplate,
    showEditTemplate,
    processEditTemplate,
    chosenWeddingTemplate,
    processDefaultTemplate,
    processSaveTemplate,
    processApplyTemplate,
    showTemplates,
    processRenameTemplate,
    processDeleteTemplate,
    processSaveWeddingTemplate,
    processApplyWeddingTemplate
};
