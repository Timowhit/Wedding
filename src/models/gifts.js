import db from './db.js';

// The guest join is scoped to the wedding, so a gift never names another wedding's guest.
const GIFT_SELECT = `SELECT g.id, g.description, g.guest_id, g.from_name, g.received_on, g.thanked_on,
                            COALESCE(gu.name, g.from_name) AS giver
                     FROM gifts g
                     LEFT JOIN guests gu ON gu.id = g.guest_id AND gu.wedding_id = g.wedding_id`;

/**
 * The wedding's gifts: thank-you notes still to send first, then by when they arrived.
 * @param {string} weddingId
 * @returns {Promise<Array<Object>>}
 */
const findGifts = async (weddingId) => {
    const result = await db.query(
        `${GIFT_SELECT} WHERE g.wedding_id = $1
         ORDER BY (g.thanked_on IS NOT NULL), g.received_on DESC NULLS LAST, g.created_at DESC, g.id;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * How many gifts still need a thank-you note.
 * @param {string} weddingId
 * @returns {Promise<number>}
 */
const countThanksToSend = async (weddingId) => {
    const result = await db.query(
        'SELECT COUNT(*)::int AS count FROM gifts WHERE wedding_id = $1 AND thanked_on IS NULL;',
        [weddingId]
    );
    return result.rows[0].count;
};

/**
 * Records a gift.
 * @param {string} weddingId
 * @param {{description: string, guestId: string|null, fromName: string|null, receivedOn: string|null}} gift
 *        Already validated; guestId is one of this wedding's guests.
 * @returns {Promise<{id: string, description: string}>}
 */
const createGift = async (weddingId, { description, guestId, fromName, receivedOn }) => {
    const result = await db.query(
        `INSERT INTO gifts (wedding_id, description, guest_id, from_name, received_on)
         VALUES ($1, $2, $3, $4, $5) RETURNING id, description;`,
        [weddingId, description, guestId, fromName, receivedOn]
    );
    return result.rows[0];
};

/**
 * Marks a gift's thank-you note as sent today, or not sent.
 * @param {string} id
 * @param {string} weddingId
 * @param {string|null} thankedOn - YYYY-MM-DD (todayIso()), or null.
 * @returns {Promise<{id: string, description: string}|null>}
 */
const setGiftThanked = async (id, weddingId, thankedOn) => {
    const result = await db.query(
        'UPDATE gifts SET thanked_on = $3 WHERE id = $1 AND wedding_id = $2 RETURNING id, description;',
        [id, weddingId, thankedOn]
    );
    return result.rows[0] ?? null;
};

/**
 * Deletes a gift, if it belongs to the wedding.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<boolean>}
 */
const deleteGift = async (id, weddingId) => {
    const result = await db.query('DELETE FROM gifts WHERE id = $1 AND wedding_id = $2;', [id, weddingId]);
    return result.rowCount > 0;
};

export { findGifts, countThanksToSend, createGift, setGiftThanked, deleteGift };
