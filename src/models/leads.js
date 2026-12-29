import { INQUIRY_REPEAT_SECONDS, LEAD_OPEN_STAGES, LEAD_STAGES } from '../constants.js';
import db, { withTransaction } from './db.js';
import { createClientWedding } from './planner.js';
import { AGENCY_OF_USER } from './users.js';
import { isValidTimeZone } from '../utils/today.js';

const FALLBACK_TIME_ZONE = 'UTC';

/**
 * A lead can still change while it is not booked, or when the wedding booked from it was deleted
 * (wedding_id is then NULL), so it can be edited and booked again.
 */
const OPEN_TO_CHANGE = `(stage <> 'booked' OR wedding_id IS NULL)`;

/** Dates as YYYY-MM-DD text, so no time zone can move them. */
const LEAD_COLUMNS = `id, name, email, phone, to_char(wedding_date, 'YYYY-MM-DD') AS wedding_date, guests,
    budget::float AS budget, source, notes, stage, to_char(follow_up_on, 'YYYY-MM-DD') AS follow_up_on, wedding_id,
    via_form, created_at,
    EXISTS (SELECT 1 FROM wedding_members m WHERE m.wedding_id = leads.wedding_id AND m.user_id = leads.user_id)
        AS in_wedding`;

/**
 * Every lead of a planner, in pipeline order, with the follow-ups due first in each stage.
 * @param {string} userId
 * @param {string} today - YYYY-MM-DD (todayIso()).
 * @returns {Promise<Array<{id: string, name: string, email: string|null, phone: string|null, wedding_date: string|null, guests: number|null, budget: number|null, source: string|null, notes: string|null, stage: string, follow_up_on: string|null, wedding_id: string|null, created_at: Date, in_wedding: boolean, due: boolean}>>}
 */
const findLeads = async (userId, today) => {
    const result = await db.query(
        `SELECT ${LEAD_COLUMNS},
                (stage = ANY($3::text[]) AND follow_up_on <= $2::date) AS due
         FROM leads
         WHERE user_id = $1
         ORDER BY array_position($4::text[], stage), follow_up_on NULLS LAST, created_at DESC, id;`,
        [userId, today, LEAD_OPEN_STAGES, LEAD_STAGES]
    );
    return result.rows;
};

/**
 * One of the planner's leads.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<object|null>} Same shape as findLeads (without `due`), or null when it isn't theirs.
 */
const findLead = async (id, userId) => {
    const result = await db.query(`SELECT ${LEAD_COLUMNS} FROM leads WHERE id = $1 AND user_id = $2;`, [id, userId]);
    return result.rows[0] ?? null;
};

/**
 * How many of a planner's open leads have a follow-up on or before today.
 * @param {string} userId
 * @param {string} today - YYYY-MM-DD.
 * @returns {Promise<number>}
 */
const countLeadsDue = async (userId, today) => {
    const result = await db.query(
        `SELECT COUNT(*)::int AS n FROM leads
         WHERE user_id = $1 AND stage = ANY($3::text[]) AND follow_up_on <= $2::date;`,
        [userId, today, LEAD_OPEN_STAGES]
    );
    return result.rows[0].n;
};

/**
 * The planner's pipeline for the business view: how many leads are at each stage, and of the
 * leads that came in since `since`, how many were booked and how many lost (the day a lead came
 * in never changes, unlike the day it was last edited).
 * @param {string} userId
 * @param {string} since - YYYY-MM-DD, counted in `timeZone`.
 * @param {string} [timeZone] - IANA name; defaults to APP_TIME_ZONE, falling back to UTC.
 * @returns {Promise<{byStage: Object<string, number>, booked: number, lost: number}>}
 */
const findLeadPipeline = async (userId, since, timeZone = process.env.APP_TIME_ZONE) => {
    const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE;
    const result = await db.query(
        `SELECT stage, COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE (created_at AT TIME ZONE $3)::date >= $2::date)::int AS recent
         FROM leads WHERE user_id = $1 GROUP BY stage;`,
        [userId, since, zone]
    );
    const byStage = Object.fromEntries(LEAD_STAGES.map((stage) => [stage, 0]));
    const recent = { booked: 0, lost: 0 };
    for (const row of result.rows) {
        byStage[row.stage] = row.total;
        if (row.stage in recent) recent[row.stage] = row.recent;
    }
    return { byStage, ...recent };
};

const valuesOf = (data) => [
    data.name,
    data.email,
    data.phone,
    data.weddingDate,
    data.guests,
    data.budget,
    data.source,
    data.notes,
    data.stage,
    data.followUpOn
];

/**
 * Adds a lead the planner typed in.
 * @param {string} userId
 * @param {object} data - From validateLead.
 * @param {import('pg').PoolClient|typeof db} [client] - Pass a transaction client to join a transaction.
 * @returns {Promise<{id: string}>}
 */
const createLead = async (userId, data, client = db) => {
    const result = await client.query(
        `INSERT INTO leads (user_id, name, email, phone, wedding_date, guests, budget, source, notes, stage, follow_up_on)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING id;`,
        [userId, ...valuesOf(data)]
    );
    return result.rows[0];
};

/**
 * Saves the edit form. A booked lead is left as it is (its details became the wedding), unless
 * that wedding was deleted.
 * @param {string} id
 * @param {string} userId
 * @param {object} data - From validateLead.
 * @returns {Promise<boolean>} False when the lead isn't theirs or is booked to a wedding.
 */
const updateLead = async (id, userId, data) => {
    const result = await db.query(
        `UPDATE leads SET name = $3, email = $4, phone = $5, wedding_date = $6, guests = $7, budget = $8, source = $9,
                notes = $10, stage = $11, follow_up_on = $12, updated_at = NOW()
         WHERE id = $1 AND user_id = $2 AND ${OPEN_TO_CHANGE};`,
        [id, userId, ...valuesOf(data)]
    );
    return result.rowCount === 1;
};

/**
 * Moves a lead to another stage (never to "booked", nor from it while its wedding exists).
 * @param {string} id
 * @param {string} userId
 * @param {string} stage - One of LEAD_PICKABLE_STAGES, already validated.
 * @returns {Promise<boolean>}
 */
const setLeadStage = async (id, userId, stage) => {
    const result = await db.query(
        `UPDATE leads SET stage = $3, updated_at = NOW() WHERE id = $1 AND user_id = $2 AND ${OPEN_TO_CHANGE};`,
        [id, userId, stage]
    );
    return result.rowCount === 1;
};

/**
 * Deletes a lead. A wedding booked from it stays.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
const deleteLead = async (id, userId) => {
    const result = await db.query('DELETE FROM leads WHERE id = $1 AND user_id = $2;', [id, userId]);
    return result.rowCount === 1;
};

/**
 * Deletes the chosen leads that came in through the inquiry form and were never booked (CLD-027:
 * clearing junk inquiries). Leads typed in by the planner, booked leads and other planners' ids
 * are left alone, whatever was sent.
 * @param {string} userId
 * @param {string[]} ids
 * @returns {Promise<number>} How many were deleted.
 */
const deleteFormLeads = async (userId, ids) => {
    if (ids.length === 0) return 0;
    const result = await db.query(
        `DELETE FROM leads
         WHERE user_id = $1 AND id = ANY($2::uuid[]) AND via_form AND stage <> 'booked' AND wedding_id IS NULL;`,
        [userId, ids]
    );
    return result.rowCount;
};

/**
 * Books a lead: in one transaction, creates the client wedding from its name, date and budget,
 * and marks the lead booked with that wedding. The row lock means two clicks make one wedding.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<{wedding: {id: string, name: string}, foundingNumber: number|null, weddingDate: string|null}|null>}
 *   Null when the lead isn't theirs or is already booked to a wedding that exists.
 * @throws {Error} Database errors roll the whole booking back.
 */
const bookLead = async (id, userId) =>
    withTransaction(async (client) => {
        const locked = await client.query(
            `SELECT name, to_char(wedding_date, 'YYYY-MM-DD') AS wedding_date, budget
             FROM leads WHERE id = $1 AND user_id = $2 AND ${OPEN_TO_CHANGE} FOR UPDATE;`,
            [id, userId]
        );
        const lead = locked.rows[0];
        if (!lead) return null;
        const { wedding, foundingNumber } = await createClientWedding(
            userId,
            { name: lead.name, weddingDate: lead.wedding_date },
            client
        );
        if (lead.budget !== null) {
            await client.query('INSERT INTO budget_limits (wedding_id, total) VALUES ($1, $2);', [
                wedding.id,
                lead.budget
            ]);
        }
        await client.query(`UPDATE leads SET stage = 'booked', wedding_id = $2, updated_at = NOW() WHERE id = $1;`, [
            id,
            wedding.id
        ]);
        return { wedding, foundingNumber, weddingDate: lead.wedding_date };
    });

/**
 * Adds a lead sent through the planner's public inquiry form: a new inquiry, due for follow-up
 * today. Refused once the planner has had `dailyLimit` form leads in the last day, so a flood
 * of submissions can't fill their pipeline (or the database). The planner's row is locked while
 * counting, so inquiries sent at the same moment cannot overshoot the limit. The same inquiry
 * sent again within `INQUIRY_REPEAT_SECONDS` (a double click on Send) returns the first lead.
 * @param {string} userId
 * @param {{name: string, email: string, phone: string|null, weddingDate: string|null, guests: number|null, budget: number|null, notes: string|null}} data - From validateInquiry.
 * @param {string} today - YYYY-MM-DD (todayIso()).
 * @param {number} dailyLimit
 * @returns {Promise<{id: string, repeat: boolean}|null>} The lead (repeat: it was already saved),
 *   or null when the daily limit is reached.
 */
const createFormLead = (userId, data, today, dailyLimit) =>
    withTransaction(async (client) => {
        await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE;', [userId]);
        const repeat = await client.query(
            `SELECT id FROM leads
             WHERE user_id = $1 AND via_form AND name = $2 AND email IS NOT DISTINCT FROM $3
               AND notes IS NOT DISTINCT FROM $4 AND created_at > NOW() - make_interval(secs => $5)
             ORDER BY created_at DESC LIMIT 1;`,
            [userId, data.name, data.email, data.notes, INQUIRY_REPEAT_SECONDS]
        );
        if (repeat.rows[0]) return { id: repeat.rows[0].id, repeat: true };
        const result = await client.query(
            `INSERT INTO leads (user_id, name, email, phone, wedding_date, guests, budget, notes, stage, follow_up_on, via_form)
             SELECT $1, $2, $3, $4, $5, $6, $7, $8, 'inquiry', $9, true
             WHERE (SELECT COUNT(*) FROM leads
                    WHERE user_id = $1 AND via_form AND created_at > NOW() - INTERVAL '1 day') < $10
             RETURNING id;`,
            [
                userId,
                data.name,
                data.email,
                data.phone,
                data.weddingDate,
                data.guests,
                data.budget,
                data.notes,
                today,
                dailyLimit
            ]
        );
        return result.rows[0] ? { id: result.rows[0].id, repeat: false } : null;
    });

/**
 * The planner whose inquiry form is on with this key, or null.
 * @param {string} key - Already checked with isInquiryKey.
 * @returns {Promise<{id: string, name: string|null, owner: {isPlanner: boolean, trialEndsAt: Date|null, plan: string|null, subscriptionStatus: string|null, agency: object|null}}|null>}
 *   name: their business name, else their own; null when neither is set (never their email: this
 *   is a public page). owner: their billing columns, for planAccess (the form needs their plan).
 */
const findInquiryPlanner = async (key) => {
    const result = await db.query(
        `SELECT id, COALESCE(NULLIF(business_name, ''), NULLIF(display_name, '')) AS name,
                trial_ends_at, plan, subscription_status, ${AGENCY_OF_USER} AS agency, inquiry_fields
         FROM users WHERE inquiry_key = $1 AND inquiry_on AND account_type = 'planner';`,
        [key]
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
        id: row.id,
        name: row.name,
        fields: row.inquiry_fields,
        owner: {
            isPlanner: true,
            trialEndsAt: row.trial_ends_at,
            plan: row.plan,
            subscriptionStatus: row.subscription_status,
            agency: row.agency
        }
    };
};

/**
 * A planner's inquiry form as their Leads page shows it.
 * @param {string} userId
 * @returns {Promise<{key: string|null, todayCount: number, fields: string[]}>} key: null while the form is off;
 *   todayCount: form inquiries in the last day (the daily limit counts these); fields: the
 *   optional questions it asks, as stored.
 */
const findInquiryForm = async (userId) => {
    const result = await db.query(
        `SELECT CASE WHEN inquiry_on THEN inquiry_key END AS key, inquiry_fields AS fields,
                (SELECT COUNT(*)::int FROM leads
                 WHERE user_id = users.id AND via_form AND created_at > NOW() - INTERVAL '1 day') AS "todayCount"
         FROM users WHERE id = $1;`,
        [userId]
    );
    return result.rows[0] ?? { key: null, todayCount: 0, fields: null };
};

/**
 * Turns a planner's inquiry form on (with the link it had before, if any), gives it a new link
 * (the old one stops working), or turns it off (its link is kept for when it comes back on).
 * @param {string} userId
 * @param {'on'|'new'|'off'} action
 * @param {string} newKey - A fresh random key, used by 'new', and by 'on' the first time.
 * @returns {Promise<void>}
 * @throws {Error} 23505 (unique_violation) in the near-impossible case the random key is taken.
 */
const setInquiryForm = async (userId, action, newKey) => {
    const changes = {
        on: 'inquiry_on = true, inquiry_key = COALESCE(inquiry_key, $2)',
        new: 'inquiry_key = $2',
        off: 'inquiry_on = false'
    };
    const params = action === 'off' ? [userId] : [userId, newKey];
    await db.query(`UPDATE users SET ${changes[action]} WHERE id = $1;`, params);
};

/**
 * Saves which optional questions a planner's inquiry form asks (CLD-026).
 * @param {string} userId
 * @param {string[]} fields - Already read with readInquiryFields.
 * @returns {Promise<void>}
 */
const setInquiryFields = async (userId, fields) => {
    await db.query(`UPDATE users SET inquiry_fields = $2::text[] WHERE id = $1 AND account_type = 'planner';`, [
        userId,
        fields
    ]);
};

export {
    findLeadPipeline,
    createFormLead,
    findInquiryPlanner,
    findInquiryForm,
    setInquiryForm,
    setInquiryFields,
    findLeads,
    findLead,
    countLeadsDue,
    createLead,
    updateLead,
    setLeadStage,
    deleteLead,
    deleteFormLeads,
    bookLead
};
