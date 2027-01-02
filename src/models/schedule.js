import db from './db.js';
import { SCHEDULE_DAY_STARTS_AT } from '../constants.js';

// The vendor join is also scoped to the wedding, so a link can never show another wedding's vendor.
const ITEM_SELECT = `SELECT s.id, to_char(s.starts_at, 'HH24:MI') AS starts_at, to_char(s.ends_at, 'HH24:MI') AS ends_at,
                            s.phase, s.title, s.location, s.vendor_id, s.contact, s.notes, s.contingency, s.done_at, s.vendor_confirmed_at,
                            EXISTS (SELECT 1 FROM wedding_members m WHERE m.wedding_id = s.wedding_id
                                    AND m.vendor_id = s.vendor_id) AS vendor_has_access,
                            v.name AS vendor_name, v.phone AS vendor_phone, v.contract_includes AS vendor_includes
                     FROM schedule_items s
                     LEFT JOIN vendors v ON v.id = s.vendor_id AND v.wedding_id = s.wedding_id`;

/**
 * SQL that sorts times after midnight (before SCHEDULE_DAY_STARTS_AT) after the rest of the day.
 * The constant is ours, never input, so it can sit in the SQL text.
 * @param {string} column A trusted column name, such as "s.starts_at".
 * @returns {string} A boolean ORDER BY term: false (the day) sorts before true (the night after).
 */
const afterMidnight = (column) => `(${column} < TIME '${SCHEDULE_DAY_STARTS_AT}')`;

// Setup, then the event, then teardown (SCHEDULE_PHASES), each from the start of the day, with times
// after midnight last; day-of mode's "next up" follows this order.
const ITEM_ORDER = `CASE s.phase WHEN 'setup' THEN 0 WHEN 'event' THEN 1 ELSE 2 END, ${afterMidnight('s.starts_at')},
                    s.starts_at, s.created_at, s.id`;

/**
 * The event-day timeline: setup, the event and teardown, each in time order. Times come back as "HH:MM".
 * @param {string} weddingId
 * @returns {Promise<Array<Object>>}
 */
const findScheduleItems = async (weddingId) => {
    const result = await db.query(`${ITEM_SELECT} WHERE s.wedding_id = $1 ORDER BY ${ITEM_ORDER};`, [weddingId]);
    return result.rows;
};

/**
 * How many event-day schedule items a wedding has.
 * @param {string} weddingId
 * @returns {Promise<number>}
 */
const countScheduleItems = async (weddingId) => {
    const result = await db.query('SELECT COUNT(*)::int AS n FROM schedule_items WHERE wedding_id = $1;', [weddingId]);
    return result.rows[0].n;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findScheduleItem = async (id, weddingId) => {
    const result = await db.query(`${ITEM_SELECT} WHERE s.id = $1 AND s.wedding_id = $2;`, [id, weddingId]);
    return result.rows[0] ?? null;
};

const VALUE_COLUMNS = 'phase, starts_at, ends_at, title, location, vendor_id, contact, notes, contingency';
const toParams = (v) => [
    v.phase,
    v.startsAt,
    v.endsAt,
    v.title,
    v.location,
    v.vendorId,
    v.contact,
    v.notes,
    v.contingency
];

/**
 * @param {string} weddingId
 * @param {{phase: 'setup'|'event'|'teardown', startsAt: string, endsAt: string|null, title: string, location: string|null, vendorId: string|null, contact: string|null, notes: string|null, contingency: string|null}} values
 *        Already validated; vendorId belongs to this wedding.
 * @returns {Promise<{id: string, title: string}>}
 */
const createScheduleItem = async (weddingId, values) => {
    const result = await db.query(
        `INSERT INTO schedule_items (wedding_id, ${VALUE_COLUMNS})
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, title;`,
        [weddingId, ...toParams(values)]
    );
    return result.rows[0];
};

/**
 * Saves an item. A vendor's confirmation is dropped when its time, place or vendor changes.
 * @param {string} id
 * @param {string} weddingId
 * @param {Object} values - As for createScheduleItem.
 * @returns {Promise<{id: string, title: string}|null>}
 */
const updateScheduleItem = async (id, weddingId, values) => {
    const result = await db.query(
        `UPDATE schedule_items
         SET phase = $3, starts_at = $4, ends_at = $5, title = $6, location = $7, vendor_id = $8, contact = $9, notes = $10,
             contingency = $11,
             vendor_confirmed_at = CASE
                 WHEN starts_at = $4::time AND ends_at IS NOT DISTINCT FROM $5::time
                      AND location IS NOT DISTINCT FROM $7 AND vendor_id IS NOT DISTINCT FROM $8::uuid
                 THEN vendor_confirmed_at END
         WHERE id = $1 AND wedding_id = $2
         RETURNING id, title;`,
        [id, weddingId, ...toParams(values)]
    );
    return result.rows[0] ?? null;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<{title: string}|null>} The removed item's title; null when it is not in this wedding.
 */
const deleteScheduleItem = async (id, weddingId) => {
    const result = await db.query('DELETE FROM schedule_items WHERE id = $1 AND wedding_id = $2 RETURNING title;', [
        id,
        weddingId
    ]);
    return result.rows[0] ?? null;
};

/**
 * Ticks an item off on the day, or back on. Ticking an item that is already done keeps the time
 * it was first done, so a double tap doesn't move it.
 * @param {string} id
 * @param {string} weddingId
 * @param {boolean} done
 * @param {Date|null} [tappedAt] - When it was tapped (a tick sent late from offline); never later
 *        than the database's own now. Null: now.
 * @returns {Promise<{id: string, title: string}|null>} Null when the item is not in this wedding.
 */
const setItemDone = async (id, weddingId, done, tappedAt = null) => {
    const result = await db.query(
        `UPDATE schedule_items
         SET done_at = CASE WHEN $3 THEN COALESCE(done_at, LEAST($4::timestamptz, NOW()), NOW()) ELSE NULL END
         WHERE id = $1 AND wedding_id = $2
         RETURNING id, title;`,
        [id, weddingId, done, tappedAt]
    );
    return result.rows[0] ?? null;
};

/**
 * A vendor says they will be there at the time they were shown, or takes that back. The item must
 * be theirs, and its time still the one on their screen: a time changed meanwhile is not confirmed.
 * @param {string} id
 * @param {string} weddingId
 * @param {string} vendorId - The signed-in vendor member's own vendor.
 * @param {{confirmed: boolean, startsAt: string, endsAt: string}} shown - Times as "HH:MM"; endsAt '' without one.
 * @returns {Promise<{title: string}|'changed'|null>} 'changed' when its time is no longer the one shown;
 *   null when it is not this vendor's item.
 */
const setVendorConfirmed = async (id, weddingId, vendorId, { confirmed, startsAt, endsAt }) => {
    const result = await db.query(
        `UPDATE schedule_items
         SET vendor_confirmed_at = CASE WHEN $4 THEN COALESCE(vendor_confirmed_at, NOW()) ELSE NULL END
         WHERE id = $1 AND wedding_id = $2 AND vendor_id = $3
           AND (NOT $4 OR (to_char(starts_at, 'HH24:MI') = $5 AND COALESCE(to_char(ends_at, 'HH24:MI'), '') = $6))
         RETURNING title;`,
        [id, weddingId, vendorId, confirmed, startsAt, endsAt]
    );
    if (result.rows[0]) return result.rows[0];
    const own = await db.query('SELECT 1 FROM schedule_items WHERE id = $1 AND wedding_id = $2 AND vendor_id = $3;', [
        id,
        weddingId,
        vendorId
    ]);
    return own.rowCount > 0 ? 'changed' : null;
};

/**
 * Clears every tick of the wedding's schedule, e.g. after a rehearsal.
 * @param {string} weddingId
 * @returns {Promise<number>} How many items were done.
 */
const clearDone = async (weddingId) => {
    const result = await db.query(
        'UPDATE schedule_items SET done_at = NULL WHERE wedding_id = $1 AND done_at IS NOT NULL;',
        [weddingId]
    );
    return result.rowCount;
};

export {
    afterMidnight,
    countScheduleItems,
    setItemDone,
    setVendorConfirmed,
    clearDone,
    findScheduleItems,
    findScheduleItem,
    createScheduleItem,
    updateScheduleItem,
    deleteScheduleItem
};
