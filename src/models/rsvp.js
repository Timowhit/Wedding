import { randomBytes } from 'node:crypto';
import { RSVP_TOKEN_BYTES } from '../constants.js';
import db, { withTransaction } from './db.js';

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
 * closing date, and the time zone its closing day is counted in) and nothing about anyone else.
 * @param {string} token - From the URL; checked for shape by the caller.
 * @returns {Promise<Object|null>}
 */
const findRsvpGuest = async (token) => {
    const result = await db.query(
        `SELECT g.id, g.name, g.rsvp, g.meal, g.diet, g.accessibility, g.plus_one, g.rsvp_answered_at,
                w.id AS wedding_id, w.name AS wedding_name, w.wedding_date,
                to_char(w.rsvp_closes_on, 'YYYY-MM-DD') AS rsvp_closes_on, w.archived_at, w.time_zone
         FROM guests g JOIN weddings w ON w.id = g.wedding_id
         WHERE g.rsvp_token = $1;`,
        [token]
    );
    return result.rows[0] ?? null;
};

/**
 * Saves a guest's own answer. Matched by the link itself (so a link replaced meanwhile saves
 * nothing) and checked again against the wedding, so an answer racing the closing date or an
 * archive is refused. A plus-one is only for a guest who already has one; an empty name keeps
 * the plus-one allowed with nobody named.
 * @param {string} token
 * @param {string} weddingId - The wedding the link was found in.
 * @param {string} today - YYYY-MM-DD, from todayIso().
 * @param {{rsvp: string, meal: string|null, diet: string|null, accessibility: string|null, plusOne: string|null}} answer
 *        Already validated.
 * @returns {Promise<boolean>} False when the link is gone or answers are closed.
 */
const saveRsvpAnswer = async (token, weddingId, today, answer) => {
    const result = await db.query(
        `UPDATE guests g
         SET rsvp = $2, meal = $3, diet = $4, accessibility = $5,
             plus_one = CASE WHEN g.plus_one IS NULL THEN NULL ELSE COALESCE($6, '') END,
             rsvp_answered_at = NOW()
         FROM weddings w
         WHERE g.rsvp_token = $1 AND g.wedding_id = $7 AND w.id = g.wedding_id
           AND w.archived_at IS NULL AND (w.rsvp_closes_on IS NULL OR w.rsvp_closes_on >= $8::date);`,
        [token, answer.rsvp, answer.meal, answer.diet, answer.accessibility, answer.plusOne, weddingId, today]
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
