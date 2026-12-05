import { WRITABLE_SUBSCRIPTION_STATUSES } from '../constants.js';
import db from './db.js';

/**
 * Who gets the app's event emails. Every query returns only real accounts (never a playground
 * trial, whose address is made up) and only people who still belong where the email points.
 */

const RECIPIENT = `u.id, u.email, u.language, COALESCE(NULLIF(u.display_name, ''), u.email) AS name`;

/**
 * The planner to tell about a new inquiry, if they want inquiry emails.
 * @param {string} plannerId
 * @returns {Promise<{id: string, email: string, language: string, name: string}|null>}
 */
const findInquiryRecipient = async (plannerId) => {
    const result = await db.query(
        `SELECT ${RECIPIENT} FROM users u
         WHERE u.id = $1 AND u.account_type = 'planner' AND NOT u.is_trial AND 'inquiries' = ANY(u.notify_kinds);`,
        [plannerId]
    );
    return result.rows[0] ?? null;
};

/**
 * The owners of a wedding (its planner, or the couple in their own wedding) who want RSVP emails.
 * Nobody is told about an archived wedding.
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, email: string, language: string, name: string}>>}
 */
const findRsvpRecipients = async (weddingId) => {
    const result = await db.query(
        `SELECT ${RECIPIENT} FROM wedding_members wm
         JOIN users u ON u.id = wm.user_id
         JOIN weddings w ON w.id = wm.wedding_id
         WHERE wm.wedding_id = $1 AND wm.role = 'owner' AND w.archived_at IS NULL
           AND NOT u.is_trial AND 'rsvps' = ANY(u.notify_kinds)
         ORDER BY u.id;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * Whoever asked a decision, to be told it was answered: only while they are still a member of
 * the wedding who can ask (not a vendor or viewer), never the person who answered, and only if
 * they want decision emails.
 * @param {string} decisionId
 * @param {string} weddingId
 * @param {string} answererId
 * @returns {Promise<{id: string, email: string, language: string, name: string}|null>}
 */
const findDecisionAsker = async (decisionId, weddingId, answererId) => {
    const result = await db.query(
        `SELECT ${RECIPIENT} FROM decisions d
         JOIN wedding_members wm ON wm.wedding_id = d.wedding_id AND wm.user_id = d.created_by
         JOIN users u ON u.id = d.created_by
         WHERE d.id = $1 AND d.wedding_id = $2 AND d.created_by <> $3
           AND wm.role IN ('owner', 'editor') AND NOT u.is_trial AND 'decisions' = ANY(u.notify_kinds);`,
        [decisionId, weddingId, answererId]
    );
    return result.rows[0] ?? null;
};

/**
 * The clients of a planner wedding: the people an invoice is sent to.
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, email: string, language: string, name: string}>>}
 */
const findInvoiceRecipients = async (weddingId) => {
    const result = await db.query(
        `SELECT ${RECIPIENT} FROM wedding_members wm
         JOIN users u ON u.id = wm.user_id
         WHERE wm.wedding_id = $1 AND wm.role = 'client' AND NOT u.is_trial
         ORDER BY u.email;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * Planners whose trial ends after `from` and no later than `until`, with no live subscription.
 * @param {Date} from
 * @param {Date} until
 * @returns {Promise<Array<{id: string, email: string, language: string, name: string, trial_ends_at: Date}>>}
 */
const findTrialsEnding = async (from, until) => {
    const result = await db.query(
        `SELECT ${RECIPIENT}, u.trial_ends_at FROM users u
         WHERE u.account_type = 'planner' AND NOT u.is_trial
           AND u.trial_ends_at > $1 AND u.trial_ends_at <= $2
           AND (u.subscription_status IS NULL OR NOT u.subscription_status = ANY($3::text[]))
         ORDER BY u.trial_ends_at, u.id;`,
        [from, until, WRITABLE_SUBSCRIPTION_STATUSES]
    );
    return result.rows;
};

/**
 * A planner, for a billing notice (always sent: it is about their account).
 * @param {string} userId
 * @returns {Promise<{id: string, email: string, language: string, name: string}|null>}
 */
const findBillingRecipient = async (userId) => {
    const result = await db.query(
        `SELECT ${RECIPIENT} FROM users u WHERE u.id = $1 AND u.account_type = 'planner' AND NOT u.is_trial;`,
        [userId]
    );
    return result.rows[0] ?? null;
};

/**
 * Saves which event emails a person wants.
 * @param {string} userId
 * @param {string[]} kinds - Already checked against NOTIFY_KINDS.
 * @returns {Promise<string[]|null>} The saved kinds, or null if there is no such user.
 */
const setNotifyKinds = async (userId, kinds) => {
    const result = await db.query('UPDATE users SET notify_kinds = $2 WHERE id = $1 RETURNING notify_kinds;', [
        userId,
        kinds
    ]);
    return result.rows[0]?.notify_kinds ?? null;
};

export {
    findInquiryRecipient,
    findRsvpRecipients,
    findDecisionAsker,
    findInvoiceRecipients,
    findTrialsEnding,
    findBillingRecipient,
    setNotifyKinds
};
