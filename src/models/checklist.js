import db, { withTransaction } from './db.js';

// The owner's name only while they are still a member: someone who left shows as nobody.
// waiting_on: the open tasks it waits for (by text); depends_on: the ids of every task it waits for.
const TASK_SELECT = `SELECT t.id, t.text, t.category, t.due_date, t.done, t.sort_order, t.created_at, t.priority, t.custom,
                            COALESCE((SELECT json_agg(p.text ORDER BY p.text) FROM checklist_task_dependencies d
                                      JOIN checklist_tasks p ON p.id = d.depends_on_id
                                      WHERE d.task_id = t.id AND NOT p.done), '[]') AS waiting_on,
                            COALESCE((SELECT array_agg(d.depends_on_id ORDER BY d.depends_on_id)
                                      FROM checklist_task_dependencies d WHERE d.task_id = t.id), '{}') AS depends_on,
                            CASE WHEN wm.user_id IS NULL THEN NULL ELSE t.assignee_id END AS assignee_id,
                            CASE WHEN wm.user_id IS NULL THEN NULL ELSE COALESCE(u.display_name, u.email) END AS assignee_name
                     FROM checklist_tasks t
                     LEFT JOIN wedding_members wm ON wm.wedding_id = t.wedding_id AND wm.user_id = t.assignee_id
                     LEFT JOIN users u ON u.id = wm.user_id`;
// High first, then normal, then low (see TASK_PRIORITIES).
const PRIORITY_ORDER = `CASE t.priority WHEN 'high' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END`;

/**
 * Tasks in display order, optionally filtered.
 * @param {string} weddingId
 * @param {{category?: string|null, status?: 'active'|'done'|null, priority?: string|null, assigneeId?: string|null}} [filters] - Already validated.
 * @returns {Promise<Array<Object>>}
 */
const findTasks = async (weddingId, { category = null, status = null, priority = null, assigneeId = null } = {}) => {
    const done = status === null ? null : status === 'done';
    const result = await db.query(
        `${TASK_SELECT}
         WHERE t.wedding_id = $1
           AND ($2::text IS NULL OR t.category = $2)
           AND ($3::boolean IS NULL OR t.done = $3)
           AND ($4::text IS NULL OR t.priority = $4)
           AND ($5::uuid IS NULL OR (t.assignee_id = $5 AND wm.user_id IS NOT NULL))
         ORDER BY t.done ASC, t.due_date ASC NULLS LAST, ${PRIORITY_ORDER}, t.sort_order ASC, t.created_at ASC;`,
        [weddingId, category, done, priority, assigneeId]
    );
    return result.rows;
};

/**
 * Progress over all of the wedding's tasks (ignores any list filter).
 * @param {string} weddingId
 * @returns {Promise<{total: number, done: number, pct: number}>}
 */
const findTaskProgress = async (weddingId) => {
    const result = await db.query(
        `SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE done) AS done
         FROM checklist_tasks WHERE wedding_id = $1;`,
        [weddingId]
    );
    const total = Number(result.rows[0].total);
    const done = Number(result.rows[0].done);
    return { total, done, pct: total === 0 ? 0 : Math.round((done / total) * 100) };
};

// Open tasks shown in the header's progress badge.
const BADGE_NEXT_TASKS = 3;

/**
 * The wedding's next open tasks: soonest due first, then high priority, then list order.
 * @param {string} weddingId
 * @param {number} limit - How many to return.
 * @returns {Promise<Array<{id: string, text: string, due_date: Date|null}>>}
 */
const findNextTasks = async (weddingId, limit) => {
    const result = await db.query(
        `SELECT t.id, t.text, t.due_date FROM checklist_tasks t
         WHERE t.wedding_id = $1 AND NOT t.done
         ORDER BY t.due_date ASC NULLS LAST, ${PRIORITY_ORDER}, t.sort_order, t.created_at
         LIMIT $2;`,
        [weddingId, limit]
    );
    return result.rows;
};

/**
 * The header's progress badge: checklist totals and the next few open tasks.
 * @param {string} weddingId
 * @returns {Promise<{total: number, done: number, pct: number, next: Array<{id: string, text: string, due_date: Date|null}>}>}
 */
const findTaskBadge = async (weddingId) => {
    const [progress, next] = await Promise.all([
        findTaskProgress(weddingId),
        findNextTasks(weddingId, BADGE_NEXT_TASKS)
    ]);
    return { ...progress, next };
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findTask = async (id, weddingId) => {
    const result = await db.query(`${TASK_SELECT} WHERE t.id = $1 AND t.wedding_id = $2;`, [id, weddingId]);
    return result.rows[0] ?? null;
};

/**
 * @param {string} weddingId
 * @param {{text: string, category: string, dueDate: string|null, priority: string, assigneeId: string|null}} values - Already validated; assigneeId is a member.
 * @returns {Promise<{id: string, text: string}>}
 * @throws {Error} With code 23505 when the wedding already has a task with the same text.
 */
const createTask = async (weddingId, { text, category, dueDate, priority, assigneeId }) => {
    const result = await db.query(
        `INSERT INTO checklist_tasks (wedding_id, text, category, due_date, priority, assignee_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, text;`,
        [weddingId, text, category, dueDate, priority, assigneeId]
    );
    return result.rows[0];
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @param {{text: string, category: string, dueDate: string|null, priority: string, assigneeId: string|null}} values - Already validated; assigneeId is a member.
 * @param {import('pg').PoolClient} [client] - Join a transaction (saving the task with what it waits for).
 * @returns {Promise<{id: string, text: string}|null>}
 * @throws {Error} With code 23505 when another task already has the same text.
 */
const updateTask = async (id, weddingId, { text, category, dueDate, priority, assigneeId }, client = db) => {
    const result = await client.query(
        `UPDATE checklist_tasks SET text = $3, category = $4, due_date = $5, priority = $6, assignee_id = $7
         WHERE id = $1 AND wedding_id = $2
         RETURNING id, text;`,
        [id, weddingId, text, category, dueDate, priority, assigneeId]
    );
    return result.rows[0] ?? null;
};

// A task waits while any task it depends on is still open.
const OPEN_PREREQUISITES = `SELECT p.text FROM checklist_task_dependencies d
                            JOIN checklist_tasks p ON p.id = d.depends_on_id
                            WHERE d.task_id = $1 AND NOT p.done`;

/**
 * Flips a task between done and not done in one statement. Ticking it is refused while a task
 * it waits for is open; unticking always works.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<{id: string, text: string, done: boolean}|{waitingOn: string[]}|null>}
 *   waitingOn: the open tasks (by text) that stopped it; null when it is not a task of the wedding.
 */
const toggleTask = async (id, weddingId) => {
    const result = await db.query(
        `UPDATE checklist_tasks t SET done = NOT done
         WHERE id = $1 AND wedding_id = $2 AND (t.done OR NOT EXISTS (${OPEN_PREREQUISITES}))
         RETURNING id, text, done;`,
        [id, weddingId]
    );
    if (result.rows[0]) return result.rows[0];
    const waiting = await db.query(`${OPEN_PREREQUISITES} AND d.wedding_id = $2 ORDER BY p.text;`, [id, weddingId]);
    return waiting.rows.length > 0 ? { waitingOn: waiting.rows.map((row) => row.text) } : null;
};

/** Locks a wedding's tasks so links between them cannot change while a cycle is checked. */
const lockTasks = (client, weddingId) =>
    client.query('SELECT id FROM checklist_tasks WHERE wedding_id = $1 ORDER BY id FOR UPDATE;', [weddingId]);

/** Whether `taskId` can be reached from `fromIds` through what each task waits for (a cycle if linked). */
const reaches = async (client, fromIds, taskId) => {
    const result = await client.query(
        `WITH RECURSIVE reach(id) AS (
             SELECT unnest($1::uuid[])
             UNION
             SELECT d.depends_on_id FROM checklist_task_dependencies d JOIN reach r ON d.task_id = r.id
         )
         SELECT EXISTS (SELECT 1 FROM reach WHERE id = $2) AS found;`,
        [fromIds, taskId]
    );
    return result.rows[0].found;
};

/**
 * Sets the tasks one task waits for, replacing what it waited for before. Refused, changing
 * nothing, when that would make a loop (A waits for B, which waits for A).
 * @param {import('pg').PoolClient} client - A transaction (withTransaction); the wedding's tasks are locked in it.
 * @param {string} taskId
 * @param {string} weddingId
 * @param {string[]} dependsOnIds - Already checked to be other tasks of the wedding.
 * @returns {Promise<'saved'|'cycle'>}
 * @throws {Error} 23503 (foreign_key_violation) for a task of another wedding; 23514 for the task itself (the validator prevents both).
 */
const setTaskDependencies = async (client, taskId, weddingId, dependsOnIds) => {
    await lockTasks(client, weddingId);
    // A path back to the task can only run through links that stay, so it is checked first.
    if (dependsOnIds.length > 0 && (await reaches(client, dependsOnIds, taskId))) return 'cycle';
    await client.query('DELETE FROM checklist_task_dependencies WHERE task_id = $1 AND wedding_id = $2;', [
        taskId,
        weddingId
    ]);
    if (dependsOnIds.length === 0) return 'saved';
    await client.query(
        `INSERT INTO checklist_task_dependencies (task_id, depends_on_id, wedding_id)
         SELECT $1, unnest($3::uuid[]), $2;`,
        [taskId, weddingId, dependsOnIds]
    );
    return 'saved';
};

/**
 * Links tasks by their text (unique in a wedding), for a template being applied: each pair is
 * [task, task it waits for]. Pairs naming a missing task, or that would make a loop, are skipped.
 * @param {string} weddingId
 * @param {Array<[string, string]>} pairs
 * @param {import('pg').PoolClient} [transaction] - Join this transaction instead of starting one.
 * @returns {Promise<number>} How many links were added.
 */
const addDependenciesByText = async (weddingId, pairs, transaction = null) => {
    if (pairs.length === 0) return 0;
    const run = transaction ? (work) => work(transaction) : withTransaction;
    return run(async (client) => {
        await lockTasks(client, weddingId);
        const ids = new Map(
            (
                await client.query(
                    'SELECT id, text FROM checklist_tasks WHERE wedding_id = $1 AND text = ANY($2::text[]);',
                    [weddingId, pairs.flat()]
                )
            ).rows.map((row) => [row.text, row.id])
        );
        let added = 0;
        for (const [text, waitsFor] of pairs) {
            const taskId = ids.get(text);
            const dependsOnId = ids.get(waitsFor);
            if (!taskId || !dependsOnId || taskId === dependsOnId) continue;
            if (await reaches(client, [dependsOnId], taskId)) continue;
            const inserted = await client.query(
                `INSERT INTO checklist_task_dependencies (task_id, depends_on_id, wedding_id) VALUES ($1, $2, $3)
                 ON CONFLICT DO NOTHING;`,
                [taskId, dependsOnId, weddingId]
            );
            added += inserted.rowCount;
        }
        return added;
    });
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<string|null>} The deleted row's text (for the activity log), or null when it is not in this wedding.
 */
const deleteTask = async (id, weddingId) => {
    const result = await db.query('DELETE FROM checklist_tasks WHERE id = $1 AND wedding_id = $2 RETURNING text;', [
        id,
        weddingId
    ]);
    return result.rows[0]?.text ?? null;
};

/**
 * Inserts several tasks in one statement, skipping any whose text the wedding already has.
 * @param {string} weddingId
 * @param {Array<{text: string, category: string, dueDate?: string|null}>} tasks - dueDate as YYYY-MM-DD.
 * @returns {Promise<number>} How many were added.
 */
const createTasksIfMissing = async (weddingId, tasks) => {
    const result = await db.query(
        `INSERT INTO checklist_tasks (wedding_id, text, category, due_date, sort_order)
         SELECT $1, t.text, t.category, t.due::date, t.ord
         FROM unnest($2::text[], $3::text[], $4::text[]) WITH ORDINALITY AS t(text, category, due, ord)
         ON CONFLICT (wedding_id, text) DO NOTHING;`,
        [
            weddingId,
            tasks.map((task) => task.text),
            tasks.map((task) => task.category),
            tasks.map((task) => task.dueDate ?? null)
        ]
    );
    return result.rowCount;
};

/**
 * Adds generated tasks (such as a booked vendor's) with their dates and priorities, skipping any
 * whose text the wedding already has, and any a vendor already has under the same task key
 * (CLD-051), so a vendor booked twice, even after a rename, never doubles its tasks.
 * @param {string} weddingId
 * @param {Array<{text: string, category: string, dueDate: string|null, priority: string, vendorId?: string, vendorTask?: string}>} tasks
 * @param {import('pg').PoolClient|typeof db} [client] - A transaction's client, so the tasks are
 *   added with the change that caused them.
 * @returns {Promise<number>} How many were added.
 */
const addTasksIfMissing = async (weddingId, tasks, client = db) => {
    if (tasks.length === 0) return 0;
    const result = await client.query(
        // No conflict target: either the same text or the same vendor's same task skips the row.
        `INSERT INTO checklist_tasks (wedding_id, text, category, due_date, priority, vendor_id, vendor_task)
         SELECT $1, t.text, t.category, t.due::date, t.priority, t.vendor::uuid, t.vendor_task
         FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[])
              AS t(text, category, due, priority, vendor, vendor_task)
         WHERE t.vendor IS NULL OR EXISTS (SELECT 1 FROM vendors v WHERE v.id = t.vendor::uuid AND v.wedding_id = $1)
         ON CONFLICT DO NOTHING;`,
        [
            weddingId,
            tasks.map((task) => task.text),
            tasks.map((task) => task.category),
            tasks.map((task) => task.dueDate),
            tasks.map((task) => task.priority),
            tasks.map((task) => task.vendorId ?? null),
            tasks.map((task) => task.vendorTask ?? null)
        ]
    );
    return result.rowCount;
};

/**
 * Renames a vendor in the standard tasks booking it added (CLD-051): each linked task's text has
 * the old name swapped for the new one, unless the wedding already has a task with that text.
 * A task someone reworded without the name is left alone.
 * @param {string} weddingId
 * @param {string} vendorId
 * @param {string} oldName
 * @param {string} newName
 * @param {import('pg').PoolClient|typeof db} [client] - The transaction that renamed the vendor.
 * @returns {Promise<number>} How many tasks were renamed.
 */
const renameVendorTasks = async (weddingId, vendorId, oldName, newName, client = db) => {
    if (!oldName || oldName === newName) return 0;
    const result = await client.query(
        `UPDATE checklist_tasks t SET text = replace(t.text, $3, $4)
         WHERE t.wedding_id = $1 AND t.vendor_id = $2 AND strpos(t.text, $3) > 0
           AND NOT EXISTS (SELECT 1 FROM checklist_tasks o
                           WHERE o.wedding_id = t.wedding_id AND o.text = replace(t.text, $3, $4));`,
        [weddingId, vendorId, oldName, newName]
    );
    return result.rowCount;
};

/**
 * Which of these task texts the wedding already has (compared without case).
 * @param {string} weddingId
 * @param {string[]} texts
 * @returns {Promise<Set<string>>} The matching texts, lowercased.
 */
const findExistingTaskTexts = async (weddingId, texts) => {
    const result = await db.query(
        `SELECT DISTINCT LOWER(text) AS text FROM checklist_tasks WHERE wedding_id = $1 AND LOWER(text) = ANY($2::text[]);`,
        [weddingId, texts.map((text) => text.toLowerCase())]
    );
    return new Set(result.rows.map((row) => row.text));
};

/**
 * Records that a wedding reached a checklist milestone. Only the first time counts, so
 * unticking a task and ticking it again doesn't replay the big celebration.
 * @param {string} weddingId
 * @param {number} milestone - A percentage from MILESTONES.
 * @returns {Promise<boolean>} True when this milestone is new for the wedding.
 */
const claimMilestone = async (weddingId, milestone) => {
    const result = await db.query(
        `UPDATE weddings SET celebrated_milestone = $2 WHERE id = $1 AND celebrated_milestone < $2;`,
        [weddingId, milestone]
    );
    return result.rowCount > 0;
};

export {
    claimMilestone,
    findExistingTaskTexts,
    findTasks,
    findTaskProgress,
    findTask,
    createTask,
    updateTask,
    toggleTask,
    setTaskDependencies,
    addDependenciesByText,
    deleteTask,
    createTasksIfMissing,
    addTasksIfMissing,
    findNextTasks,
    findTaskBadge,
    renameVendorTasks
};
