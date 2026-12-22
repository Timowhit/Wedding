import db from './db.js';
import { APPOINTMENT_DEFAULT_MINUTES } from '../constants.js';

const MINUTES_PER_DAY = 24 * 60;
const minuteOf = (column) => `(EXTRACT(HOUR FROM ${column})::int * 60 + EXTRACT(MINUTE FROM ${column})::int)`;
// The minute after its day's midnight at which an appointment is over: its end time (the next
// day's when the end is earlier than the start, CLD-002), an hour after a start with no end, and
// the end of the day for one with no time.
const ENDS_AT_MINUTE = `CASE WHEN a.starts_at IS NULL THEN ${MINUTES_PER_DAY}
                             WHEN a.ends_at IS NULL THEN ${minuteOf('a.starts_at')} + ${APPOINTMENT_DEFAULT_MINUTES}
                             WHEN a.ends_at < a.starts_at THEN ${minuteOf('a.ends_at')} + ${MINUTES_PER_DAY}
                             ELSE ${minuteOf('a.ends_at')} END`;
/**
 * True while an appointment is still to come or under way at `today` + `minute` (SQL parameters),
 * so one that ended an hour ago leaves "Coming up" without waiting for midnight, and one that
 * runs past midnight stays until it ends.
 */
const stillOn = (today, minute) => `(a.starts_on > ${today}::date
     OR (a.starts_on = ${today}::date AND ${ENDS_AT_MINUTE} > ${minute}::int)
     OR (a.starts_on = ${today}::date - 1 AND ${ENDS_AT_MINUTE} - ${MINUTES_PER_DAY} > ${minute}::int))`;

/**
 * "HH:MM" as minutes after midnight.
 * @param {string} time
 * @returns {number}
 */
const minutesOf = (time) => {
    const [hours, minutes] = time.split(':').map(Number);
    return hours * 60 + minutes;
};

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
 * A wedding's appointments, split into those still to come or under way at `now` and past ones.
 * Dates come back as "YYYY-MM-DD" and times as "HH:MM".
 * @param {string} weddingId
 * @param {{today: string, time: string}} now - The wedding's date and wall-clock time (weddingNow()).
 * @param {string|null} [vendorId] - Only those linked to this vendor (what a vendor member sees).
 * @returns {Promise<{upcoming: Array<Object>, past: Array<Object>}>}
 */
const findAppointments = async (weddingId, now, vendorId = null) => {
    const result = await db.query(
        `${APPOINTMENT_SELECT.replace(' FROM appointments a', `, ${stillOn('$3', '$4')} AS still_on FROM appointments a`)}
         WHERE a.wedding_id = $1 AND ($2::uuid IS NULL OR a.vendor_id = $2) ${APPOINTMENT_ORDER};`,
        [weddingId, vendorId, now.today, minutesOf(now.time)]
    );
    const upcoming = [];
    const past = [];
    for (const { still_on: stillOnNow, ...row } of result.rows) (stillOnNow ? upcoming : past).push(row);
    // Most recent first: the meeting you just had is the one you look back at.
    return { upcoming, past: past.reverse() };
};

/**
 * The next few appointments not yet over at `now`, for the dashboard.
 * @param {string} weddingId
 * @param {{today: string, time: string}} now - The wedding's date and wall-clock time (weddingNow()).
 * @param {number} limit
 * @param {string|null} [vendorId] - Only those linked to this vendor.
 * @returns {Promise<Array<Object>>}
 */
const findUpcomingAppointments = async (weddingId, now, limit, vendorId = null) => {
    const result = await db.query(
        `${APPOINTMENT_SELECT}
         WHERE a.wedding_id = $1 AND ${stillOn('$2', '$5')} AND ($4::uuid IS NULL OR a.vendor_id = $4)
         ${APPOINTMENT_ORDER} LIMIT $3;`,
        [weddingId, now.today, limit, vendorId, minutesOf(now.time)]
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
 * @returns {Promise<string|null>} The deleted row's title (for the activity log), or null when it is not in this wedding.
 */
const deleteAppointment = async (id, weddingId) => {
    const result = await db.query('DELETE FROM appointments WHERE id = $1 AND wedding_id = $2 RETURNING title;', [
        id,
        weddingId
    ]);
    return result.rows[0]?.title ?? null;
};

export {
    findAppointments,
    findUpcomingAppointments,
    findAppointment,
    createAppointment,
    updateAppointment,
    deleteAppointment
};
