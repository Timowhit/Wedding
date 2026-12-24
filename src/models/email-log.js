import db from './db.js';
import { EMAIL_LOG_RETENTION_MONTHS } from '../constants.js';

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

/**
 * The emails sent about a wedding, newest first, for its Sent emails page (CLD-050). No subject or
 * body is kept, so this is what kind of email went to which address, when, and whether it went.
 * @param {string} weddingId
 * @param {number} limit
 * @returns {Promise<Array<{kind: string, to_email: string, status: string, created_at: Date}>>}
 */
const findWeddingEmails = async (weddingId, limit) => {
    const result = await db.query(
        `SELECT kind, to_email, status, created_at FROM email_log
         WHERE wedding_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2;`,
        [weddingId, limit]
    );
    return result.rows;
};

/**
 * Deletes log rows older than EMAIL_LOG_RETENTION_MONTHS, so addresses are not kept for ever
 * (CLD-057). Run from the daily reminders job. Dedupe keys belong to one event (a billing period,
 * a trial's last day) whose retries come within days, so removing year-old keys sends nothing twice.
 * @param {string} today - YYYY-MM-DD in APP_TIME_ZONE (todayIso()).
 * @returns {Promise<number>} How many rows were deleted.
 */
const purgeOldEmailLogs = async (today) => {
    const result = await db.query(
        'DELETE FROM email_log WHERE created_at < ($1::date - make_interval(months => $2::int));',
        [today, EMAIL_LOG_RETENTION_MONTHS]
    );
    return result.rowCount;
};

/**
 * How every email the app tried to send in the last hours ended, counted by kind, status and
 * error code (no addresses), for the delivery alarm (CLD-059).
 * @param {number} hours
 * @returns {Promise<Array<{kind: string, status: string, error: string|null, count: number}>>}
 */
const countRecentEmailOutcomes = async (hours) => {
    const result = await db.query(
        `SELECT kind, status, error, COUNT(*)::int AS count FROM email_log
         WHERE created_at >= now() - make_interval(hours => $1)
         GROUP BY kind, status, error ORDER BY kind, status, error;`,
        [hours]
    );
    return result.rows;
};

export {
    countRecentEmailOutcomes,
    startEmailLog,
    finishEmailLog,
    findEmailsAbout,
    findWeddingEmails,
    purgeOldEmailLogs
};
