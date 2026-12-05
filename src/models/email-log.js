import db from './db.js';

/** PostgreSQL's unique_violation: the dedupe key was already used. */
const PG_UNIQUE_VIOLATION = '23505';

/**
 * Starts a log row for an email about to be sent. With a dedupe key, only the first attempt for
 * that key gets a row: the unique constraint decides, so two copies of the same event racing
 * each other still send one email.
 * @param {{kind: string, to: string, userId?: string|null, weddingId?: string|null, refId?: string|null, dedupeKey?: string|null}} entry
 * @returns {Promise<string|null>} The new row's id, or null when the dedupe key was used before.
 */
const startEmailLog = async ({ kind, to, userId = null, weddingId = null, refId = null, dedupeKey = null }) => {
    try {
        const result = await db.query(
            `INSERT INTO email_log (kind, to_email, user_id, wedding_id, ref_id, dedupe_key)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id;`,
            [kind, to, userId, weddingId, refId, dedupeKey]
        );
        return result.rows[0].id;
    } catch (error) {
        if (error.code === PG_UNIQUE_VIOLATION) return null;
        throw error;
    }
};

/**
 * Records how a logged email ended. A failed one keeps a short error code, never the
 * provider's message (it can repeat addresses). A failed email with a dedupe key gives the
 * key up, so the event can try again later (the next webhook retry or daily run).
 * @param {string} id
 * @param {{sent: boolean, error?: string|null}} outcome
 * @returns {Promise<void>}
 */
const finishEmailLog = async (id, { sent, error = null }) => {
    await db.query(
        `UPDATE email_log
         SET status = CASE WHEN $2 THEN 'sent' ELSE 'failed' END,
             sent_at = CASE WHEN $2 THEN now() END,
             error = $3,
             dedupe_key = CASE WHEN $2 THEN dedupe_key END
         WHERE id = $1;`,
        [id, sent, sent ? null : (error ?? 'send_failed')]
    );
};

/**
 * The emails sent about one record of a wedding (an invoice), newest first, for its page.
 * @param {string} refId
 * @param {string} weddingId
 * @returns {Promise<Array<{to_email: string, status: string, created_at: Date}>>}
 */
const findEmailsAbout = async (refId, weddingId) => {
    const result = await db.query(
        `SELECT to_email, status, created_at FROM email_log
         WHERE ref_id = $1 AND wedding_id = $2 ORDER BY created_at DESC, id DESC LIMIT 20;`,
        [refId, weddingId]
    );
    return result.rows;
};

export { startEmailLog, finishEmailLog, findEmailsAbout };
