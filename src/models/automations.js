import { AUTOMATION_LIMIT, MAX_TEMPLATES_PER_USER } from '../constants.js';
import db, { withTransaction } from './db.js';
import { applyChecklistTemplate } from './templates.js';
import { AGENCY_OF_USER } from './users.js';

// How many past runs the Automations page shows.
const RECENT_RUNS = 30;

/**
 * A planner's automations, oldest first, with the template each one adds and its last run.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, trigger: string, filter_value: string|null, template_id: string, template_name: string, enabled: boolean, runs: number, tasks_added: number}>>}
 */
const findAutomations = async (userId) => {
    const result = await db.query(
        `SELECT a.id, a.name, a.trigger, a.filter_value, a.template_id, t.name AS template_name, a.enabled,
                (SELECT count(*)::int FROM automation_runs r WHERE r.automation_id = a.id AND r.status = 'done') AS runs,
                (SELECT COALESCE(sum(r.tasks_added), 0)::int FROM automation_runs r WHERE r.automation_id = a.id) AS tasks_added
         FROM automations a
         JOIN templates t ON t.id = a.template_id
         WHERE a.user_id = $1
         ORDER BY a.created_at ASC, a.id ASC;`,
        [userId]
    );
    return result.rows;
};

/**
 * One of the planner's automations.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<{id: string, name: string, trigger: string, filter_value: string|null, template_id: string, enabled: boolean}|null>}
 */
const findAutomation = async (id, userId) => {
    const result = await db.query(
        `SELECT id, name, trigger, filter_value, template_id, enabled
         FROM automations WHERE id = $1 AND user_id = $2;`,
        [id, userId]
    );
    return result.rows[0] ?? null;
};

/**
 * Adds an automation, unless the planner already has AUTOMATION_LIMIT of them. The count and the
 * insert are one statement, so two quick submissions cannot pass the limit together; the template
 * is looked up through the planner, so another person's template id adds nothing.
 * @param {string} userId
 * @param {{name: string, trigger: string, filterValue: string|null, templateId: string}} data - Validated.
 * @returns {Promise<{id: string}|null>} null at the limit or for a template that is not theirs.
 */
const createAutomation = async (userId, { name, trigger, filterValue, templateId }) => {
    const result = await db.query(
        `INSERT INTO automations (user_id, name, trigger, filter_value, template_id)
         SELECT $1, $2, $3, $4, t.id FROM templates t
         WHERE t.id = $5 AND t.user_id = $1 AND t.kind = 'checklist'
           AND (SELECT count(*) FROM automations WHERE user_id = $1) < $6
         RETURNING id;`,
        [userId, name, trigger, filterValue, templateId, AUTOMATION_LIMIT]
    );
    return result.rows[0] ?? null;
};

/**
 * Turns on ready-made automations (REQ-102): for each, a rule for its vendor category and the
 * checklist template it adds. A template of the planner's that already has the name is used as it
 * is, never overwritten. The person's row is locked, so a double click adds each only once; a
 * category that already has a rule, and anything past the limits, is skipped.
 * @param {string} userId
 * @param {Array<{name: string, category: string, items: Array<object>}>} starters - From availableStarters.
 * @param {import('pg').PoolClient} [joined] - Join an existing transaction instead of starting one.
 * @returns {Promise<string[]>} The names of the rules added.
 */
const addStarterAutomations = (userId, starters, joined) => {
    const add = async (client) => {
        await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE;', [userId]);
        const added = [];
        for (const { name, category, items } of starters) {
            const free = await client.query(
                `SELECT 1 WHERE (SELECT count(*) FROM automations WHERE user_id = $1) < $3
                   AND NOT EXISTS (SELECT 1 FROM automations
                                   WHERE user_id = $1 AND trigger = 'vendor_booked' AND filter_value = $2);`,
                [userId, category, AUTOMATION_LIMIT]
            );
            if (free.rowCount === 0) continue;
            await client.query(
                `INSERT INTO templates (user_id, kind, name, items)
                 SELECT $1, 'checklist', $2, $3::jsonb
                 WHERE (SELECT count(*) FROM templates WHERE user_id = $1) < $4
                 ON CONFLICT (user_id, kind, name) DO NOTHING;`,
                [userId, name, JSON.stringify(items), MAX_TEMPLATES_PER_USER]
            );
            const rule = await client.query(
                `INSERT INTO automations (user_id, name, trigger, filter_value, template_id)
                 SELECT $1, $2, 'vendor_booked', $3, id FROM templates
                 WHERE user_id = $1 AND kind = 'checklist' AND name = $2;`,
                [userId, name, category]
            );
            if (rule.rowCount === 1) added.push(name);
        }
        return added;
    };
    return joined ? add(joined) : withTransaction(add);
};

/**
 * Changes an automation. Its past runs are kept, so a rule that already ran for a vendor or
 * decision does not run for it again after an edit.
 * @param {string} id
 * @param {string} userId
 * @param {{name: string, trigger: string, filterValue: string|null, templateId: string}} data - Validated.
 * @returns {Promise<boolean>} Whether it was the planner's and the template theirs.
 */
const updateAutomation = async (id, userId, { name, trigger, filterValue, templateId }) => {
    const result = await db.query(
        `UPDATE automations a SET name = $3, trigger = $4, filter_value = $5, template_id = t.id, updated_at = NOW()
         FROM templates t
         WHERE a.id = $1 AND a.user_id = $2 AND t.id = $6 AND t.user_id = $2 AND t.kind = 'checklist';`,
        [id, userId, name, trigger, filterValue, templateId]
    );
    return result.rowCount === 1;
};

/**
 * Turns an automation on or off.
 * @param {string} id
 * @param {string} userId
 * @param {boolean} enabled
 * @returns {Promise<{name: string, enabled: boolean}|null>}
 */
const setAutomationEnabled = async (id, userId, enabled) => {
    const result = await db.query(
        `UPDATE automations SET enabled = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2
         RETURNING name, enabled;`,
        [id, userId, enabled]
    );
    return result.rows[0] ?? null;
};

/**
 * Deletes an automation and its run history. Tasks it added stay on the checklists.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<string|null>} Its name, or null when it was not the planner's.
 */
const deleteAutomation = async (id, userId) => {
    const result = await db.query('DELETE FROM automations WHERE id = $1 AND user_id = $2 RETURNING name;', [
        id,
        userId
    ]);
    return result.rows[0]?.name ?? null;
};

/**
 * The planner's latest automation runs, with the wedding and the vendor or decision each was for.
 * Only weddings they are still an owner or editor of: after leaving a wedding they see nothing of it.
 * @param {string} userId
 * @returns {Promise<Array<{automation_name: string, wedding_name: string, subject: string|null, status: string, tasks_added: number, ran_at: Date}>>}
 */
const findRecentRuns = async (userId) => {
    const result = await db.query(
        `SELECT a.name AS automation_name, w.name AS wedding_name,
                COALESCE((SELECT v.name FROM vendors v WHERE v.id = r.subject_id AND v.wedding_id = r.wedding_id),
                         (SELECT d.title FROM decisions d WHERE d.id = r.subject_id AND d.wedding_id = r.wedding_id)) AS subject,
                r.status, r.tasks_added, r.ran_at
         FROM automation_runs r
         JOIN automations a ON a.id = r.automation_id
         JOIN weddings w ON w.id = r.wedding_id
         JOIN wedding_members wm ON wm.wedding_id = r.wedding_id AND wm.user_id = a.user_id AND wm.role IN ('owner', 'editor')
         WHERE a.user_id = $1
         ORDER BY r.ran_at DESC, r.id DESC
         LIMIT $2;`,
        [userId, RECENT_RUNS]
    );
    return result.rows;
};

/**
 * The enabled rules for one trigger in one wedding: rules of the wedding's owners and editors
 * (never a client, viewer or vendor) who are planners, whose filter matches, with a checklist
 * template that is still theirs. Each comes with its owner's billing columns, so the caller can
 * check their plan (planAccess) before running it.
 * @param {import('pg').PoolClient} client
 * @param {string} trigger
 * @param {string} weddingId
 * @param {string} filterText - The vendor's category, or the decision's title.
 * @returns {Promise<Array<{id: string, name: string, user_id: string, template_items: unknown, owner: {isPlanner: boolean, trialEndsAt: Date|null, plan: string|null, subscriptionStatus: string|null, agency: object|null}}>>}
 */
const findRulesToRun = async (client, trigger, weddingId, filterText) => {
    const result = await client.query(
        `SELECT a.id, a.name, a.user_id, t.items AS template_items,
                users.account_type, users.trial_ends_at, users.plan, users.subscription_status,
                ${AGENCY_OF_USER} AS agency
         FROM automations a
         JOIN templates t ON t.id = a.template_id AND t.user_id = a.user_id AND t.kind = 'checklist'
         JOIN wedding_members wm ON wm.user_id = a.user_id AND wm.wedding_id = $2 AND wm.role IN ('owner', 'editor')
         JOIN users ON users.id = a.user_id AND users.account_type = 'planner'
         WHERE a.enabled AND a.trigger = $1
           AND (a.filter_value IS NULL
                OR (a.trigger = 'vendor_booked' AND a.filter_value = $3)
                OR (a.trigger = 'decision_approved' AND strpos(lower($3), lower(a.filter_value)) > 0))
         ORDER BY a.created_at ASC, a.id ASC;`,
        [trigger, weddingId, filterText]
    );
    return result.rows.map((row) => ({
        id: row.id,
        name: row.name,
        user_id: row.user_id,
        template_items: row.template_items,
        owner: {
            isPlanner: row.account_type === 'planner',
            trialEndsAt: row.trial_ends_at,
            plan: row.plan,
            subscriptionStatus: row.subscription_status,
            agency: row.agency
        }
    }));
};

/**
 * Decisions whose approval added one of the planner's own checklist templates and that no rule of
 * theirs covers yet, so it can be offered as a rule (REQ-106). Only in client weddings they own or
 * edit; none at AUTOMATION_LIMIT. A rule that is turned off still counts: they chose that.
 * @param {string} userId
 * @param {{weddingId?: string|null, decisionId?: string|null}} where - All of one wedding's, or one decision.
 * @returns {Promise<Array<{id: string, title: string, template_id: string}>>}
 */
const findRepeatableDecisions = async (userId, { weddingId = null, decisionId = null }) => {
    const result = await db.query(
        `SELECT d.id, d.title, t.id AS template_id
         FROM decisions d
         JOIN weddings w ON w.id = d.wedding_id AND w.planner_managed
         JOIN wedding_members wm ON wm.wedding_id = w.id AND wm.user_id = $1 AND wm.role IN ('owner', 'editor')
         JOIN templates t ON t.id = d.on_approve_template_id AND t.user_id = $1 AND t.kind = 'checklist'
         WHERE d.on_approve_applied_at IS NOT NULL
           AND (d.wedding_id = $2 OR d.id = $3)
           AND (SELECT count(*) FROM automations WHERE user_id = $1) < $4
           AND NOT EXISTS (SELECT 1 FROM automations a
                           WHERE a.user_id = $1 AND a.trigger = 'decision_approved' AND a.template_id = t.id
                             AND (a.filter_value IS NULL OR strpos(lower(d.title), lower(a.filter_value)) > 0));`,
        [userId, weddingId, decisionId, AUTOMATION_LIMIT]
    );
    return result.rows;
};

/**
 * Runs one rule for one vendor or decision inside a savepoint of the caller's transaction: a rule
 * that already ran for it adds nothing (the unique 'done' run decides, also between two requests
 * at once), and a rule that fails is rolled back alone and recorded as failed, so the change
 * that triggered it still saves.
 * @param {import('pg').PoolClient} client - Inside a transaction.
 * @param {{id: string, template_items: unknown}} rule - From findRulesToRun.
 * @param {{id: string, wedding_date: Date|string|null}} wedding
 * @param {string} subjectId - The vendor or decision.
 * @returns {Promise<{status: 'done'|'skipped'|'failed', added: number}>}
 */
const runRule = async (client, rule, wedding, subjectId) => {
    await client.query('SAVEPOINT automation_rule;');
    try {
        const claimed = await client.query(
            `INSERT INTO automation_runs (automation_id, wedding_id, subject_id, status)
             VALUES ($1, $2, $3, 'done')
             ON CONFLICT (automation_id, wedding_id, subject_id) WHERE status = 'done' DO NOTHING
             RETURNING id;`,
            [rule.id, wedding.id, subjectId]
        );
        if (claimed.rowCount === 0) {
            await client.query('RELEASE SAVEPOINT automation_rule;');
            return { status: 'skipped', added: 0 };
        }
        const { added } = await applyChecklistTemplate(wedding, rule.template_items, client);
        await client.query('UPDATE automation_runs SET tasks_added = $2 WHERE id = $1;', [claimed.rows[0].id, added]);
        await client.query('RELEASE SAVEPOINT automation_rule;');
        return { status: 'done', added };
    } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT automation_rule;');
        await client.query(
            `INSERT INTO automation_runs (automation_id, wedding_id, subject_id, status) VALUES ($1, $2, $3, 'failed');`,
            [rule.id, wedding.id, subjectId]
        );
        await client.query('RELEASE SAVEPOINT automation_rule;');
        // Ids and the database code only: never task text, names or other wedding data.
        console.error(`Automation ${rule.id} failed for wedding ${wedding.id}: ${err.code ?? err.name}`);
        return { status: 'failed', added: 0 };
    }
};

export {
    addStarterAutomations,
    findAutomations,
    findAutomation,
    createAutomation,
    updateAutomation,
    setAutomationEnabled,
    deleteAutomation,
    findRecentRuns,
    findRulesToRun,
    findRepeatableDecisions,
    runRule
};
