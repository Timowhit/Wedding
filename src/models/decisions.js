import db from './db.js';

// on_approve_*: the checklist template added when it is approved (CLD-073), and when it was.
const DECISION_COLUMNS = `d.id, d.title, d.details, d.due_date, d.status, d.comment, d.answered_at, d.created_at,
                          COALESCE(answerer.display_name, answerer.email) AS answered_by_name,
                          d.on_approve_template_id, d.on_approve_applied_at, tpl.name AS on_approve_template_name`;
const FROM_DECISIONS = `FROM decisions d LEFT JOIN users answerer ON answerer.id = d.answered_by
                        LEFT JOIN templates tpl ON tpl.id = d.on_approve_template_id`;

/**
 * Decisions of a wedding: those waiting for an answer first (open, then sent back), then answered
 * ones; within each group the soonest due date first.
 * @param {string} weddingId
 * @returns {Promise<Array<Object>>}
 */
const findDecisions = async (weddingId) => {
    const result = await db.query(
        `SELECT ${DECISION_COLUMNS} ${FROM_DECISIONS}
         WHERE d.wedding_id = $1
         ORDER BY CASE d.status WHEN 'open' THEN 0 WHEN 'changes_requested' THEN 1 ELSE 2 END,
                  d.due_date ASC NULLS LAST, d.created_at ASC, d.id ASC;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findDecision = async (id, weddingId) => {
    const result = await db.query(
        `SELECT ${DECISION_COLUMNS} ${FROM_DECISIONS} WHERE d.id = $1 AND d.wedding_id = $2;`,
        [id, weddingId]
    );
    return result.rows[0] ?? null;
};

/**
 * @param {string} weddingId
 * @param {string} userId - Who asks.
 * @param {{title: string, details: string|null, dueDate: string|null, onApproveTemplateId?: string|null}} values - Already validated; the template is one the asker may choose.
 * @returns {Promise<{id: string, title: string}>}
 */
const createDecision = async (weddingId, userId, { title, details, dueDate, onApproveTemplateId = null }) => {
    const result = await db.query(
        `INSERT INTO decisions (wedding_id, created_by, title, details, due_date, on_approve_template_id)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, title;`,
        [weddingId, userId, title, details, dueDate, onApproveTemplateId]
    );
    return result.rows[0];
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @param {{title: string, details: string|null, dueDate: string|null, onApproveTemplateId?: string|null}} values - Already validated.
 * @returns {Promise<{id: string, title: string}|null>}
 */
const updateDecision = async (id, weddingId, { title, details, dueDate, onApproveTemplateId = null }) => {
    const result = await db.query(
        `UPDATE decisions SET title = $3, details = $4, due_date = $5, on_approve_template_id = $6
         WHERE id = $1 AND wedding_id = $2
         RETURNING id, title;`,
        [id, weddingId, title, details, dueDate, onApproveTemplateId]
    );
    return result.rows[0] ?? null;
};

/**
 * Records the couple's answer. An approved decision is final until the asker reopens it, so an answer
 * sent from a page loaded before the approval changes nothing.
 * @param {string} id
 * @param {string} weddingId
 * @param {string} userId - Who answers.
 * @param {{status: 'approved'|'changes_requested', comment: string|null}} answer - Already validated.
 * @param {import('pg').PoolClient} [client] - Join a transaction (an approval that adds tasks).
 * @returns {Promise<{id: string, title: string, status: string, on_approve_template_id: string|null, on_approve_applied_at: Date|null}|null>}
 *   Null if missing or already approved.
 */
const answerDecision = async (id, weddingId, userId, { status, comment }, client = db) => {
    const result = await client.query(
        `UPDATE decisions SET status = $4, comment = $5, answered_by = $3, answered_at = NOW()
         WHERE id = $1 AND wedding_id = $2 AND status <> 'approved'
         RETURNING id, title, status, on_approve_template_id, on_approve_applied_at;`,
        [id, weddingId, userId, status, comment]
    );
    return result.rows[0] ?? null;
};

/**
 * Records that a decision's approval added its template's tasks, so approving it again adds nothing.
 * @param {string} id
 * @param {string} weddingId
 * @param {import('pg').PoolClient} client - The approval's transaction.
 * @returns {Promise<void>}
 */
const markApprovalTasksAdded = async (id, weddingId, client) => {
    await client.query(`UPDATE decisions SET on_approve_applied_at = NOW() WHERE id = $1 AND wedding_id = $2;`, [
        id,
        weddingId
    ]);
};

/**
 * Puts a decision back to open and clears the previous answer.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<boolean>}
 */
const reopenDecision = async (id, weddingId) => {
    const result = await db.query(
        `UPDATE decisions SET status = 'open', comment = NULL, answered_by = NULL, answered_at = NULL
         WHERE id = $1 AND wedding_id = $2;`,
        [id, weddingId]
    );
    return result.rowCount > 0;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<string|null>} The deleted row's title (for the activity log), or null when it is not in this wedding.
 */
const deleteDecision = async (id, weddingId) => {
    const result = await db.query('DELETE FROM decisions WHERE id = $1 AND wedding_id = $2 RETURNING title;', [
        id,
        weddingId
    ]);
    return result.rows[0]?.title ?? null;
};

/**
 * @param {string} weddingId
 * @returns {Promise<number>} Decisions still waiting for an answer.
 */
const countOpenDecisions = async (weddingId) => {
    const result = await db.query(
        `SELECT COUNT(*)::int AS n FROM decisions WHERE wedding_id = $1 AND status = 'open';`,
        [weddingId]
    );
    return result.rows[0].n;
};

/**
 * How many decisions a wedding has, and how many are approved (the couple's progress strip).
 * @param {string} weddingId
 * @returns {Promise<{total: number, approved: number}>}
 */
const findDecisionCounts = async (weddingId) => {
    const result = await db.query(
        `SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'approved')::int AS approved
         FROM decisions WHERE wedding_id = $1;`,
        [weddingId]
    );
    return result.rows[0];
};

export {
    findDecisionCounts,
    findDecisions,
    findDecision,
    createDecision,
    updateDecision,
    answerDecision,
    markApprovalTasksAdded,
    reopenDecision,
    deleteDecision,
    countOpenDecisions
};
