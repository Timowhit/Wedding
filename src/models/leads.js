import { LEAD_OPEN_STAGES, LEAD_STAGES } from '../constants.js';
import db, { withTransaction } from './db.js';
import { createClientWedding } from './planner.js';

/**
 * A lead can still change while it is not booked, or when the wedding booked from it was deleted
 * (wedding_id is then NULL), so it can be edited and booked again.
 */
const OPEN_TO_CHANGE = `(stage <> 'booked' OR wedding_id IS NULL)`;

/** Dates as YYYY-MM-DD text, so no time zone can move them. */
const LEAD_COLUMNS = `id, name, email, phone, to_char(wedding_date, 'YYYY-MM-DD') AS wedding_date, guests,
    budget::float AS budget, source, notes, stage, to_char(follow_up_on, 'YYYY-MM-DD') AS follow_up_on, wedding_id,
    via_form, created_at`;

/**
 * Every lead of a planner, in pipeline order, with the follow-ups due first in each stage.
 * @param {string} userId
 * @param {string} today - YYYY-MM-DD (todayIso()).
 * @returns {Promise<Array<{id: string, name: string, email: string|null, phone: string|null, wedding_date: string|null, guests: number|null, budget: number|null, source: string|null, notes: string|null, stage: string, follow_up_on: string|null, wedding_id: string|null, created_at: Date, due: boolean}>>}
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
 * @returns {Promise<{id: string}>}
 */
const createLead = async (userId, data) => {
    const result = await db.query(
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
 * of submissions can't fill their pipeline (or the database).
 * @param {string} userId
 * @param {{name: string, email: string, phone: string|null, weddingDate: string|null, guests: number|null, budget: number|null, notes: string|null}} data - From validateInquiry.
 * @param {string} today - YYYY-MM-DD (todayIso()).
 * @param {number} dailyLimit
 * @returns {Promise<boolean>} False when the daily limit is reached.
 */
const createFormLead = async (userId, data, today, dailyLimit) => {
    const result = await db.query(
        `INSERT INTO leads (user_id, name, email, phone, wedding_date, guests, budget, notes, stage, follow_up_on, via_form)
         SELECT $1, $2, $3, $4, $5, $6, $7, $8, 'inquiry', $9, true
         WHERE (SELECT COUNT(*) FROM leads
                WHERE user_id = $1 AND via_form AND created_at > NOW() - INTERVAL '1 day') < $10;`,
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
    return result.rowCount === 1;
};

/**
 * The planner whose inquiry form has this key, or null when no form is on with it.
 * @param {string} key - Already checked with isInquiryKey.
 * @returns {Promise<{id: string, name: string}|null>} name: their business name, else their own.
 */
const findInquiryPlanner = async (key) => {
    const result = await db.query(
        `SELECT id, COALESCE(NULLIF(business_name, ''), display_name, email) AS name
         FROM users WHERE inquiry_key = $1 AND account_type = 'planner';`,
        [key]
    );
    return result.rows[0] ?? null;
};

/**
 * The key of a planner's inquiry form link.
 * @param {string} userId
 * @returns {Promise<string|null>} Null when the form is off.
 */
const findInquiryKey = async (userId) => {
    const result = await db.query('SELECT inquiry_key FROM users WHERE id = $1;', [userId]);
    return result.rows[0]?.inquiry_key ?? null;
};

/**
 * Turns a planner's inquiry form on with a new key (the old link stops working), or off.
 * @param {string} userId
 * @param {string|null} key - Null turns the form off.
 * @returns {Promise<void>}
 * @throws {Error} 23505 (unique_violation) in the near-impossible case the random key is taken.
 */
const setInquiryKey = async (userId, key) => {
    await db.query('UPDATE users SET inquiry_key = $2 WHERE id = $1;', [userId, key]);
};

export {
    createFormLead,
    findInquiryPlanner,
    findInquiryKey,
    setInquiryKey,
    findLeads,
    findLead,
    countLeadsDue,
    createLead,
    updateLead,
    setLeadStage,
    deleteLead,
    bookLead
};
