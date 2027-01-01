import { MAX_TEMPLATES_PER_USER, VENDOR_STATUSES } from '../constants.js';
import { toIsoDate } from '../utils/format.js';
import {
    dependencyPairsOf,
    dueDateFrom,
    normaliseChecklistItems,
    normaliseWeddingTemplate
} from '../validators/templates.js';
import { addDependenciesByText } from './checklist.js';
import { addCategoriesWithPlans } from './budget.js';
import { addCustomFieldsIfMissing } from './custom-fields.js';
import db from './db.js';
import { findScheduleItems } from './schedule.js';
import { addVendorsIfMissing } from './vendors.js';

// A list template's items are an array; a whole wedding's are an object of lists.
const ITEM_COUNT = `CASE WHEN jsonb_typeof(items) = 'array' THEN jsonb_array_length(items)
    ELSE (SELECT COALESCE(SUM(jsonb_array_length(value)), 0)::int FROM jsonb_each(items) WHERE jsonb_typeof(value) = 'array') END`;

/**
 * A person's templates, newest first, optionally of one kind.
 * @param {string} userId
 * @param {'checklist'|'schedule'|'wedding'} [kind]
 * @returns {Promise<Array<{id: string, kind: string, name: string, item_count: number, updated_at: Date, is_default: boolean}>>}
 *   is_default: their default whole-wedding template for new client weddings.
 */
const findTemplates = async (userId, kind = null) => {
    const result = await db.query(
        `SELECT id, kind, name, ${ITEM_COUNT} AS item_count, updated_at,
                COALESCE(id = (SELECT default_template_id FROM users WHERE id = $1), false) AS is_default
         FROM templates
         WHERE user_id = $1 AND ($2::text IS NULL OR kind = $2)
         ORDER BY kind ASC, LOWER(name) ASC, id ASC;`,
        [userId, kind]
    );
    return result.rows;
};

/**
 * One of the person's templates with its items.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<{id: string, kind: string, name: string, items: unknown}|null>} Null if it isn't theirs.
 */
const findTemplate = async (id, userId) => {
    const result = await db.query('SELECT id, kind, name, items FROM templates WHERE id = $1 AND user_id = $2;', [
        id,
        userId
    ]);
    return result.rows[0] ?? null;
};

/**
 * A planner's default whole-wedding template with its items, or null when they have none.
 * @param {string} userId
 * @returns {Promise<{id: string, kind: string, name: string, items: unknown}|null>}
 */
const findDefaultTemplate = async (userId) => {
    const result = await db.query(
        `SELECT t.id, t.kind, t.name, t.items FROM users u
         JOIN templates t ON t.id = u.default_template_id AND t.user_id = u.id AND t.kind = 'wedding'
         WHERE u.id = $1;`,
        [userId]
    );
    return result.rows[0] ?? null;
};

/**
 * Makes one of the person's whole-wedding templates their default for new client weddings, or
 * clears the default (null).
 * @param {string} userId
 * @param {string|null} templateId - Already checked with isUuid.
 * @returns {Promise<boolean>} False when the template is not one of their whole-wedding templates.
 */
const setDefaultTemplate = async (userId, templateId) => {
    const result = await db.query(
        `UPDATE users SET default_template_id = $2
         WHERE id = $1 AND ($2::uuid IS NULL OR EXISTS (
             SELECT 1 FROM templates WHERE id = $2 AND user_id = $1 AND kind = 'wedding'));`,
        [userId, templateId]
    );
    return result.rowCount > 0;
};

/**
 * @param {string} userId
 * @returns {Promise<number>}
 */
const countTemplates = async (userId) => {
    const result = await db.query('SELECT COUNT(*)::int AS count FROM templates WHERE user_id = $1;', [userId]);
    return result.rows[0].count;
};

/**
 * Saves a template; an existing template of the same kind and name gets the new items.
 * @param {string} userId
 * @param {'checklist'|'schedule'} kind
 * @param {string} name - Already validated.
 * @param {Array<object>} items - Already built from the wedding.
 * @returns {Promise<{id: string, replaced: boolean}>}
 */
const saveTemplate = async (userId, kind, name, items) => {
    const result = await db.query(
        `INSERT INTO templates (user_id, kind, name, items) VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (user_id, kind, name) DO UPDATE SET items = EXCLUDED.items
         RETURNING id, (xmax <> 0) AS replaced;`,
        [userId, kind, name, JSON.stringify(items)]
    );
    return result.rows[0];
};

/**
 * Adds a checklist template written by hand. Unlike saveTemplate it never replaces one.
 * @param {string} userId
 * @param {{name: string, items: Array<object>}} data - Already validated.
 * @returns {Promise<boolean>} False when they already have MAX_TEMPLATES_PER_USER templates.
 * @throws {Error} PG_ERRORS.UNIQUE_VIOLATION when they already have a checklist template of that name.
 */
const createChecklistTemplate = async (userId, { name, items }) => {
    const result = await db.query(
        `INSERT INTO templates (user_id, kind, name, items)
         SELECT $1, 'checklist', $2, $3::jsonb
         WHERE (SELECT count(*) FROM templates WHERE user_id = $1) < $4;`,
        [userId, name, JSON.stringify(items), MAX_TEMPLATES_PER_USER]
    );
    return result.rowCount > 0;
};

/**
 * Changes a checklist template's name and tasks.
 * @param {string} id
 * @param {string} userId
 * @param {{name: string, items: Array<object>}} data - Already validated.
 * @returns {Promise<boolean>} False when it isn't one of their checklist templates.
 * @throws {Error} PG_ERRORS.UNIQUE_VIOLATION when another of theirs has that name.
 */
const updateChecklistTemplate = async (id, userId, { name, items }) => {
    const result = await db.query(
        `UPDATE templates SET name = $3, items = $4::jsonb
         WHERE id = $1 AND user_id = $2 AND kind = 'checklist';`,
        [id, userId, name, JSON.stringify(items)]
    );
    return result.rowCount > 0;
};

/**
 * @param {string} id
 * @param {string} userId
 * @param {string} name - Already validated.
 * @returns {Promise<boolean>} False when the template isn't theirs.
 * @throws {Error} PG_ERRORS.UNIQUE_VIOLATION when they already have a template of that kind and name.
 */
const renameTemplate = async (id, userId, name) => {
    const result = await db.query('UPDATE templates SET name = $3 WHERE id = $1 AND user_id = $2;', [id, userId, name]);
    return result.rowCount > 0;
};

/**
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
const deleteTemplate = async (id, userId) => {
    const result = await db.query('DELETE FROM templates WHERE id = $1 AND user_id = $2;', [id, userId]);
    return result.rowCount > 0;
};

/**
 * Adds checklist tasks to a wedding, skipping texts the checklist already has.
 * @param {string} weddingId
 * @param {Array<{text: string, category: string, dueDate: string|null}>} items - Already normalised.
 * @param {import('pg').PoolClient} [client] - Join a transaction.
 * @returns {Promise<{added: number, skipped: number}>}
 */
const addChecklistItems = async (weddingId, items, client = db) => {
    const result = await client.query(
        `INSERT INTO checklist_tasks (wedding_id, text, category, due_date, sort_order)
         SELECT $1, t.text, t.category, t.due::date, t.ord
         FROM unnest($2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS t(text, category, due, ord)
         ON CONFLICT (wedding_id, text) DO NOTHING;`,
        [weddingId, items.map((i) => i.text), items.map((i) => i.category), items.map((i) => i.dueDate)]
    );
    return { added: result.rowCount, skipped: items.length - result.rowCount };
};

/**
 * Adds a checklist template to a wedding: its tasks dated back from the wedding's day, texts the
 * checklist already has skipped, and what each task waits for linked (skipping loops).
 * @param {{id: string, wedding_date: Date|string|null}} wedding
 * @param {unknown} storedItems - The template's items as stored; normalised here.
 * @param {import('pg').PoolClient} [client] - Join a transaction (an approval that adds tasks).
 * @returns {Promise<{added: number, skipped: number, needsDate: boolean}>} needsDate: some tasks
 *   had a date relative to the wedding, which has none yet, so they were added undated.
 */
const applyChecklistTemplate = async (wedding, storedItems, client) => {
    const weddingIso = toIsoDate(wedding.wedding_date) || null;
    const items = normaliseChecklistItems(storedItems);
    const { added, skipped } = await addChecklistItems(
        wedding.id,
        items.map((item) => ({ ...item, dueDate: dueDateFrom(weddingIso, item.daysBefore) })),
        client
    );
    await addDependenciesByText(wedding.id, dependencyPairsOf(items), client);
    return { added, skipped, needsDate: !weddingIso && items.some((item) => item.daysBefore !== null) };
};

/**
 * A checklist template chosen for a decision, found only among the templates of the wedding's
 * asking side (its owner and editors, never a client, viewer or vendor), so a template id from
 * anyone else's library never reaches the wedding.
 * @param {string} id
 * @param {string} weddingId
 * @param {import('pg').PoolClient} [client]
 * @returns {Promise<{id: string, name: string, items: unknown}|null>}
 */
const findAskerTemplate = async (id, weddingId, client = db) => {
    const result = await client.query(
        `SELECT t.id, t.name, t.items FROM templates t
         JOIN wedding_members wm ON wm.user_id = t.user_id AND wm.wedding_id = $2 AND wm.role IN ('owner', 'editor')
         WHERE t.id = $1 AND t.kind = 'checklist';`,
        [id, weddingId]
    );
    return result.rows[0] ?? null;
};

/**
 * Adds event-day schedule items to a wedding.
 * @param {string} weddingId
 * @param {Array<{phase?: string, startsAt: string, endsAt: string|null, title: string, location: string|null, notes: string|null, contingency: string|null}>} items - Already normalised.
 * @returns {Promise<number>} How many were added.
 */
const addScheduleItems = async (weddingId, items) => {
    const result = await db.query(
        `INSERT INTO schedule_items (wedding_id, starts_at, ends_at, title, location, notes, contingency, phase)
         SELECT $1, t.starts_at::time, t.ends_at::time, t.title, t.location, t.notes, t.contingency, t.phase
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
              AS t(starts_at, ends_at, title, location, notes, contingency, phase);`,
        [
            weddingId,
            items.map((i) => i.startsAt),
            items.map((i) => i.endsAt),
            items.map((i) => i.title),
            items.map((i) => i.location),
            items.map((i) => i.notes),
            items.map((i) => i.contingency),
            items.map((i) => i.phase ?? 'event')
        ]
    );
    return result.rowCount;
};

/**
 * Adds a whole-wedding template to a wedding: tasks dated from its day (with what each waits for), the schedule, budget
 * categories and plans, vendors (as Researching) and custom fields. Nothing is added twice.
 * @param {{id: string, wedding_date: Date|string|null}} wedding
 * @param {unknown} storedItems - The template's items as stored.
 * @param {{userId: string, name: string}} actor - Who is making the change, for the money history.
 * @returns {Promise<void>}
 */
const applyWeddingTemplate = async (wedding, storedItems, actor) => {
    const items = normaliseWeddingTemplate(storedItems);
    const weddingIso = toIsoDate(wedding.wedding_date) || null;
    await addChecklistItems(
        wedding.id,
        items.tasks.map((item) => ({ ...item, dueDate: dueDateFrom(weddingIso, item.daysBefore) }))
    );
    await addDependenciesByText(wedding.id, dependencyPairsOf(items.tasks));
    // Schedule items have no natural key, so they are only added to an empty schedule.
    if ((await findScheduleItems(wedding.id)).length === 0) await addScheduleItems(wedding.id, items.schedule);
    await addCategoriesWithPlans(wedding.id, items.categories, actor);
    await addVendorsIfMissing(wedding.id, items.vendors, VENDOR_STATUSES[0]);
    await addCustomFieldsIfMissing(wedding.id, items.fields);
};

export {
    createChecklistTemplate,
    updateChecklistTemplate,
    applyWeddingTemplate,
    applyChecklistTemplate,
    findAskerTemplate,
    findTemplates,
    findTemplate,
    findDefaultTemplate,
    setDefaultTemplate,
    countTemplates,
    saveTemplate,
    renameTemplate,
    deleteTemplate,
    addChecklistItems,
    addScheduleItems
};
