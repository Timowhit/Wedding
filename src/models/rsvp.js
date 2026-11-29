import { randomBytes } from 'node:crypto';
import db, { withTransaction } from './db.js';

/** 32 random bytes: a link nobody can guess or count through. */
const RSVP_TOKEN_BYTES = 32;
const newToken = () => randomBytes(RSVP_TOKEN_BYTES).toString('base64url');

/**
 * Gives every guest of the wedding who has no RSVP link one. Existing links are kept, so links
 * already sent keep working.
 * @param {string} weddingId
 * @returns {Promise<number>} How many links were made.
 */
const createMissingRsvpTokens = (weddingId) =>
    withTransaction(async (client) => {
        const { rows } = await client.query(
            'SELECT id FROM guests WHERE wedding_id = $1 AND rsvp_token IS NULL FOR UPDATE;',
            [weddingId]
        );
        for (const { id } of rows) {
            await client.query('UPDATE guests SET rsvp_token = $3 WHERE id = $1 AND wedding_id = $2;', [
                id,
                weddingId,
                newToken()
            ]);
        }
        return rows.length;
    });

/**
 * Replaces one guest's link: the old one stops working at once.
 * @param {string} guestId
 * @param {string} weddingId
 * @returns {Promise<{id: string, name: string}|null>} Null when the guest is not in this wedding.
 */
const replaceRsvpToken = async (guestId, weddingId) => {
    const result = await db.query(
        'UPDATE guests SET rsvp_token = $3 WHERE id = $1 AND wedding_id = $2 RETURNING id, name;',
        [guestId, weddingId, newToken()]
    );
    return result.rows[0] ?? null;
};

/**
 * The guest a link belongs to, with what the RSVP page shows of their wedding (name, date,
 * closing date) and nothing about anyone else.
 * @param {string} token - From the URL; checked for shape by the caller.
 * @returns {Promise<Object|null>}
 */
const findRsvpGuest = async (token) => {
    const result = await db.query(
        `SELECT g.id, g.name, g.rsvp, g.meal, g.diet, g.accessibility, g.plus_one, g.rsvp_answered_at,
                w.id AS wedding_id, w.name AS wedding_name, w.wedding_date,
                to_char(w.rsvp_closes_on, 'YYYY-MM-DD') AS rsvp_closes_on, w.archived_at
         FROM guests g JOIN weddings w ON w.id = g.wedding_id
         WHERE g.rsvp_token = $1;`,
        [token]
    );
    return result.rows[0] ?? null;
};

/**
 * Saves a guest's own answer. Matched by the link itself, so a link replaced meanwhile saves
 * nothing. A plus-one's name is only kept for a guest who already has a plus-one; an empty
 * name keeps the one on file.
 * @param {string} token
 * @param {{rsvp: string, meal: string|null, diet: string|null, accessibility: string|null, plusOne: string|null}} answer
 *        Already validated.
 * @returns {Promise<boolean>} False when the link no longer exists.
 */
const saveRsvpAnswer = async (token, answer) => {
    const result = await db.query(
        `UPDATE guests
         SET rsvp = $2, meal = $3, diet = $4, accessibility = $5,
             plus_one = CASE WHEN plus_one IS NULL THEN NULL ELSE COALESCE($6, plus_one) END,
             rsvp_answered_at = NOW()
         WHERE rsvp_token = $1;`,
        [token, answer.rsvp, answer.meal, answer.diet, answer.accessibility, answer.plusOne]
    );
    return result.rowCount > 0;
};

/**
 * The last day guests can answer through their links (null: no closing date).
 * @param {string} weddingId
 * @param {string|null} closesOn - YYYY-MM-DD, already validated.
 * @returns {Promise<void>}
 */
const setRsvpClosesOn = async (weddingId, closesOn) => {
    await db.query('UPDATE weddings SET rsvp_closes_on = $2 WHERE id = $1;', [weddingId, closesOn]);
};

export { createMissingRsvpTokens, replaceRsvpToken, findRsvpGuest, saveRsvpAnswer, setRsvpClosesOn };
