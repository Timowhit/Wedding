import db from './db.js';

// The vendor join is scoped to the wedding, so a link never names another wedding's vendor.
const APPOINTMENT_SELECT = `SELECT a.id, a.title, to_char(a.starts_on, 'YYYY-MM-DD') AS starts_on,
                                   to_char(a.starts_at, 'HH24:MI') AS starts_at, to_char(a.ends_at, 'HH24:MI') AS ends_at,
                                   a.location, a.attendees, a.notes, a.vendor_id, v.name AS vendor_name,
                                   a.created_at, a.updated_at
                            FROM appointments a
                            LEFT JOIN vendors v ON v.id = a.vendor_id AND v.wedding_id = a.wedding_id`;
// Untimed appointments sort after timed ones on the same day.
const APPOINTMENT_ORDER = 'ORDER BY a.starts_on, a.starts_at NULLS LAST, a.created_at, a.id';

/**
 * A wedding's appointments, split into those still to come (from `today`) and past ones.
 * Dates come back as "YYYY-MM-DD" and times as "HH:MM".
 * @param {string} weddingId
 * @param {string} today - YYYY-MM-DD, from todayIso().
 * @param {string|null} [vendorId] - Only those linked to this vendor (what a vendor member sees).
 * @returns {Promise<{upcoming: Array<Object>, past: Array<Object>}>}
 */
const findAppointments = async (weddingId, today, vendorId = null) => {
    const result = await db.query(
        `${APPOINTMENT_SELECT} WHERE a.wedding_id = $1 AND ($2::uuid IS NULL OR a.vendor_id = $2) ${APPOINTMENT_ORDER};`,
        [weddingId, vendorId]
    );
    return {
        upcoming: result.rows.filter((row) => row.starts_on >= today),
        // Most recent first: the meeting you just had is the one you look back at.
        past: result.rows.filter((row) => row.starts_on < today).reverse()
    };
};

/**
 * The next few appointments from today on, for the dashboard.
 * @param {string} weddingId
 * @param {string} today - YYYY-MM-DD.
 * @param {number} limit
 * @param {string|null} [vendorId] - Only those linked to this vendor.
 * @returns {Promise<Array<Object>>}
 */
const findUpcomingAppointments = async (weddingId, today, limit, vendorId = null) => {
    const result = await db.query(
        `${APPOINTMENT_SELECT}
         WHERE a.wedding_id = $1 AND a.starts_on >= $2::date AND ($4::uuid IS NULL OR a.vendor_id = $4)
         ${APPOINTMENT_ORDER} LIMIT $3;`,
        [weddingId, today, limit, vendorId]
    );
    return result.rows;
};

/**
 * One appointment of the wedding.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findAppointment = async (id, weddingId) => {
    const result = await db.query(`${APPOINTMENT_SELECT} WHERE a.id = $1 AND a.wedding_id = $2;`, [id, weddingId]);
    return result.rows[0] ?? null;
};

const toParams = (v) => [v.title, v.startsOn, v.startsAt, v.endsAt, v.location, v.attendees, v.notes, v.vendorId];

/**
 * Adds an appointment to the wedding.
 * @param {string} weddingId
 * @param {{title: string, startsOn: string, startsAt: string|null, endsAt: string|null, location: string|null, attendees: string|null, notes: string|null, vendorId: string|null}} values
 *        Already validated; vendorId is one of this wedding's vendors.
 * @returns {Promise<{id: string, title: string}>}
 */
const createAppointment = async (weddingId, values) => {
    const result = await db.query(
        `INSERT INTO appointments (wedding_id, title, starts_on, starts_at, ends_at, location, attendees, notes, vendor_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id, title;`,
        [weddingId, ...toParams(values)]
    );
    return result.rows[0];
};

/**
 * Replaces an appointment's details, if it belongs to the wedding.
 * @param {string} id
 * @param {string} weddingId
 * @param {Object} values - As for createAppointment.
 * @returns {Promise<{id: string, title: string}|null>}
 */
const updateAppointment = async (id, weddingId, values) => {
    const result = await db.query(
        `UPDATE appointments
         SET title = $3, starts_on = $4, starts_at = $5, ends_at = $6, location = $7, attendees = $8, notes = $9, vendor_id = $10,
             updated_at = NOW()
         WHERE id = $1 AND wedding_id = $2
         RETURNING id, title;`,
        [id, weddingId, ...toParams(values)]
    );
    return result.rows[0] ?? null;
};

/**
 * Deletes an appointment, if it belongs to the wedding.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<boolean>}
 */
const deleteAppointment = async (id, weddingId) => {
    const result = await db.query('DELETE FROM appointments WHERE id = $1 AND wedding_id = $2;', [id, weddingId]);
    return result.rowCount > 0;
};

export {
    findAppointments,
    findUpcomingAppointments,
    findAppointment,
    createAppointment,
    updateAppointment,
    deleteAppointment
};
