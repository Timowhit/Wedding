import { RSVP_DIGEST_FIRST_HOURS, WRITABLE_SUBSCRIPTION_STATUSES } from '../constants.js';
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
 * The owners of a wedding (its planner, or the couple in their own wedding) who want an email for
 * each RSVP answer; those who chose the daily summary get findRsvpDigests instead (CLD-050).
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
           AND NOT u.is_trial AND 'rsvps' = ANY(u.notify_kinds) AND u.rsvp_email_mode = 'each'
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
 * The daily RSVP summaries due (CLD-050): for each person who wants RSVP emails as one summary a
 * day, the answers guests gave through their RSVP links in the weddings they own (not archived)
 * since their last summary, or in the last RSVP_DIGEST_FIRST_HOURS for a first one, up to `now`.
 * People with nothing new are left out.
 * @param {Date} now
 * @returns {Promise<Array<{id: string, email: string, language: string, name: string, answers: Array<{wedding_id: string, wedding_name: string, guest_name: string, rsvp: string, plus_one: string|null}>}>>}
 */
const findRsvpDigests = async (now) => {
    const result = await db.query(
        `SELECT ${RECIPIENT}, w.id AS wedding_id, w.name AS wedding_name, g.name AS guest_name, g.rsvp, g.plus_one
         FROM users u
         JOIN wedding_members wm ON wm.user_id = u.id AND wm.role = 'owner'
         JOIN weddings w ON w.id = wm.wedding_id AND w.archived_at IS NULL
         JOIN guests g ON g.wedding_id = w.id
         WHERE u.rsvp_email_mode = 'daily' AND 'rsvps' = ANY(u.notify_kinds) AND NOT u.is_trial
           AND g.rsvp_answered_at <= $1
           AND g.rsvp_answered_at > COALESCE(u.rsvp_digest_sent_at, $1::timestamptz - make_interval(hours => $2))
         ORDER BY u.id, LOWER(w.name), w.id, g.rsvp_answered_at, g.id;`,
        [now, RSVP_DIGEST_FIRST_HOURS]
    );
    const people = new Map();
    for (const { id, email, language, name, ...answer } of result.rows) {
        if (!people.has(id)) people.set(id, { id, email, language, name, answers: [] });
        people.get(id).answers.push(answer);
    }
    return [...people.values()];
};

/**
 * Records that a person's RSVP summary covered everything up to `until`.
 * @param {string} userId
 * @param {Date} until
 * @returns {Promise<void>}
 */
const markRsvpDigestSent = async (userId, until) => {
    await db.query('UPDATE users SET rsvp_digest_sent_at = $2 WHERE id = $1;', [userId, until]);
};

/**
 * Saves which event emails a person wants, and how RSVP emails come.
 * @param {string} userId
 * @param {{kinds: string[], rsvpMode: string}} prefs - Already checked against NOTIFY_KINDS and RSVP_EMAIL_MODES.
 * @returns {Promise<{kinds: string[], rsvpMode: string}|null>} What was saved, or null if there is no such user.
 */
const setNotifyPrefs = async (userId, { kinds, rsvpMode }) => {
    // Starting the summary now means the first one holds only answers given after the switch,
    // never ones an email already told them about.
    const result = await db.query(
        `UPDATE users SET notify_kinds = $2, rsvp_email_mode = $3,
                rsvp_digest_sent_at = CASE WHEN rsvp_email_mode = $3 THEN rsvp_digest_sent_at ELSE NOW() END
         WHERE id = $1 RETURNING notify_kinds, rsvp_email_mode;`,
        [userId, kinds, rsvpMode]
    );
    const row = result.rows[0];
    return row ? { kinds: row.notify_kinds, rsvpMode: row.rsvp_email_mode } : null;
};

export {
    findInquiryRecipient,
    findRsvpRecipients,
    findDecisionAsker,
    findInvoiceRecipients,
    findTrialsEnding,
    findBillingRecipient,
    findRsvpDigests,
    markRsvpDigestSent,
    setNotifyPrefs
};
