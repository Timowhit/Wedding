import { noteActivity } from '../middleware/activity.js';
import { DEFAULT_TASK_PRIORITY, TASK_CATEGORIES, TASK_PRIORITIES, TASK_STATUSES } from '../constants.js';
import { findMembers } from '../models/weddings.js';
import { PG_ERRORS, withTransaction } from '../models/db.js';
import {
    createTask,
    createTasksIfMissing,
    deleteTask,
    findTask,
    claimMilestone,
    findTaskProgress,
    findTasks,
    setTaskDependencies,
    toggleTask,
    updateTask
} from '../models/checklist.js';
import { findTemplates } from '../models/templates.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { toIsoDate } from '../utils/format.js';
import { exampleTasks } from '../utils/example-tasks.js';
import { weddingToday } from '../utils/today.js';
import { celebrationFor, nextStreak } from '../utils/celebrate.js';
import { findCustomFields, saveCustomValues } from '../models/custom-fields.js';
import { readCustomForm } from './custom-fields.js';
import { customFormValues } from '../validators/custom-fields.js';
import { isUuid, readChoice, readText } from '../validators/common.js';
import { validateTask, validateTaskDependencies } from '../validators/planning.js';

const EMPTY_TASK = {
    text: '',
    category: TASK_CATEGORIES[0],
    due_date: '',
    priority: DEFAULT_TASK_PRIORITY,
    assignee_id: ''
};
// ?who=me shows the signed-in person's tasks.
const WHO_FILTERS = Object.freeze(['me']);

/** The wedding's members as owner options: { id, name }. Vendors never own tasks (they can't see them). */
const ownerOptions = async (weddingId) =>
    (await findMembers(weddingId))
        .filter((member) => member.role !== 'vendor')
        .map((member) => ({ id: member.user_id, name: member.display_name || member.email }));
const DASHBOARD_PATH = '/';
const DUPLICATE_ERROR = { field: 'text', key: 'checklist.duplicate' };
const CYCLE_ERROR = { field: 'depends_on', key: 'checklist.dependencyCycle' };

/** The wedding's other tasks, which a task may wait for. */
const dependencyOptions = async (weddingId, taskId) =>
    (await findTasks(weddingId))
        .filter((task) => task.id !== taskId)
        .map((task) => ({ id: task.id, text: task.text, done: task.done }))
        .sort((a, b) => a.text.localeCompare(b.text));

const renderChecklist = async (req, res, { status = 200, taskForm, templateForm } = {}) => {
    const weddingId = req.wedding.id;
    const filters = {
        category: readChoice(req.query.category, TASK_CATEGORIES),
        status: readChoice(req.query.status, TASK_STATUSES),
        priority: readChoice(req.query.priority, TASK_PRIORITIES),
        who: readChoice(req.query.who, WHO_FILTERS)
    };
    const assigneeId = filters.who === 'me' ? req.session.user.id : null;
    const [tasks, progress, templates, owners, customFields] = await Promise.all([
        findTasks(weddingId, { ...filters, assigneeId }),
        findTaskProgress(weddingId),
        findTemplates(req.session.user.id, 'checklist'),
        ownerOptions(weddingId),
        findCustomFields(weddingId, 'task')
    ]);

    res.status(status).render('checklist', {
        title: req.t('checklist.title'),
        tasks,
        progress,
        filters,
        categories: TASK_CATEGORIES,
        priorities: TASK_PRIORITIES,
        owners,
        customFields,
        today: weddingToday(req.wedding),
        taskForm: taskForm ?? { values: EMPTY_TASK, errors: [] },
        templates,
        templateForm: templateForm ?? { values: { name: '' }, errors: [] }
    });
};

const renderEditTask = async (req, res, { status = 200, id, values, errors = [] }) =>
    res.status(status).render('edit-task', {
        title: req.t('checklist.editTitle'),
        formAction: `/checklist/${id}/edit`,
        categories: TASK_CATEGORIES,
        priorities: TASK_PRIORITIES,
        owners: await ownerOptions(req.wedding.id),
        customFields: await findCustomFields(req.wedding.id, 'task'),
        taskOptions: await dependencyOptions(req.wedding.id, id),
        values,
        errors
    });

/** Validates a task form against this wedding's members, with its custom fields. */
const readTaskForm = async (req) => {
    const task = validateTask(
        req.body,
        (await ownerOptions(req.wedding.id)).map((owner) => owner.id)
    );
    const custom = await readCustomForm(req, 'task');
    return {
        values: { ...task.values, custom: custom.values },
        data: task.data,
        custom: custom.data,
        errors: [...task.errors, ...custom.errors]
    };
};

const showChecklist = (req, res) => renderChecklist(req, res);

const processNewTask = async (req, res) => {
    const { values, data, custom, errors } = await readTaskForm(req);
    if (errors.length === 0) {
        try {
            const task = await createTask(req.wedding.id, data);
            await saveCustomValues('task', task.id, req.wedding.id, custom);
            setFlash(req, 'success', 'checklist.taskAdded', { name: data.text });
            return res.redirect(backTo(req, '/checklist'));
        } catch (err) {
            if (err.code !== PG_ERRORS.UNIQUE_VIOLATION) throw err;
            errors.push(DUPLICATE_ERROR);
        }
    }
    renderChecklist(req, res, { status: 400, taskForm: { values, errors } });
};

const showEditTask = async (req, res, next) => {
    const task = isUuid(req.params.id) ? await findTask(req.params.id, req.wedding.id) : null;
    if (!task) return next();
    renderEditTask(req, res, {
        id: task.id,
        values: {
            text: task.text,
            category: task.category,
            due_date: toIsoDate(task.due_date),
            priority: task.priority,
            assignee_id: task.assignee_id ?? '',
            depends_on: task.depends_on,
            custom: customFormValues(task.custom)
        }
    });
};

const processEditTask = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await findTask(req.params.id, req.wedding.id))) return next();
    const id = req.params.id;
    const form = await readTaskForm(req);
    const dependencies = validateTaskDependencies(
        req.body,
        (await dependencyOptions(req.wedding.id, id)).map((task) => task.id)
    );
    const values = { ...form.values, ...dependencies.values };
    const errors = [...form.errors, ...dependencies.errors];
    if (errors.length === 0) {
        try {
            // What it waits for and the task itself are saved together, or neither is.
            // A loop is found before anything is written, so a refused save changes nothing.
            const outcome = await withTransaction(async (client) => {
                const linked = await setTaskDependencies(client, id, req.wedding.id, dependencies.data.dependsOnIds);
                if (linked === 'cycle') return linked;
                return (await updateTask(id, req.wedding.id, form.data, client)) ? 'saved' : 'missing';
            });
            if (outcome === 'missing') return next();
            if (outcome === 'saved') {
                await saveCustomValues('task', id, req.wedding.id, form.custom);
                setFlash(req, 'success', 'checklist.taskSaved', { name: form.data.text });
                return res.redirect(backTo(req, '/checklist'));
            }
            errors.push(CYCLE_ERROR);
        } catch (err) {
            if (err.code !== PG_ERRORS.UNIQUE_VIOLATION) throw err;
            errors.push(DUPLICATE_ERROR);
        }
    }
    renderEditTask(req, res, { status: 400, id, values, errors });
};

const processToggleTask = async (req, res, next) => {
    const task = isUuid(req.params.id) ? await toggleTask(req.params.id, req.wedding.id) : null;
    if (!task) return next();
    if (task.waitingOn) {
        setFlash(req, 'error', 'checklist.stillWaiting', { tasks: task.waitingOn.join(', ') });
        return res.redirect(backTo(req, '/checklist'));
    }
    noteActivity(req, task.done ? 'checklist.ticked' : 'checklist.unticked', { name: task.text });
    // Ticking a task off is celebrated on the next page: confetti (partials/celebrate.ejs) and a
    // notice, which fades, can be dismissed and is announced like every other notice. Quick
    // successive ticks are a streak: the confetti stacks and the notice clears sooner.
    if (task.done) {
        const reached = celebrationFor(await findTaskProgress(req.wedding.id));
        const isNew = reached.milestone !== null && (await claimMilestone(req.wedding.id, reached.milestone));
        const streak = nextStreak(req.session.tickStreak, { weddingId: req.wedding.id, now: Date.now() });
        req.session.tickStreak = streak;
        const celebration = { ...reached, milestone: isNew ? reached.milestone : null, streak: streak.count };
        req.session.celebrate = { ...celebration, weddingId: req.wedding.id };
        const headline = req.t(
            celebration.milestone ? `celebrate.milestone${celebration.milestone}` : 'celebrate.nice'
        );
        setFlash(req, 'success', 'celebrate.flash', {
            headline,
            done: celebration.done,
            total: celebration.total,
            pct: celebration.pct
        });
    }
    res.redirect(backTo(req, '/checklist'));
};

const processDeleteTask = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteTask(req.params.id, req.wedding.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'checklist.taskRemoved', { name });
    // The dashboard lists the next tasks with a delete button too; send that person back there.
    const fromDashboard = readText(req.body?.return_to) === DASHBOARD_PATH;
    res.redirect(fromDashboard ? DASHBOARD_PATH : backTo(req, '/checklist'));
};

/** Adds the example tasks (in the current language, dated from the wedding day), skipping any the wedding already has. */
const processExampleTasks = async (req, res) => {
    const tasks = exampleTasks(req.t, toIsoDate(req.wedding.wedding_date) || null, weddingToday(req.wedding));
    const added = await createTasksIfMissing(req.wedding.id, tasks);
    if (added > 0) setFlash(req, 'success', 'checklist.examplesAdded', { count: added });
    else setFlash(req, 'info', 'checklist.examplesNone');
    res.redirect(backTo(req, '/checklist'));
};

export {
    renderChecklist,
    showChecklist,
    processNewTask,
    showEditTask,
    processEditTask,
    processToggleTask,
    processDeleteTask,
    processExampleTasks
};
