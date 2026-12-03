import db from './db.js';

// The weddings a planner can log time on: their memberships, never one where they are a vendor.
const MY_WEDDINGS = `SELECT w.id, w.name, w.archived_at, wm.hourly_rate
                     FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
                     WHERE wm.user_id = $1 AND wm.role <> 'vendor'`;
// Filters shared by the list and the totals: $2 one wedding or null, $3 a month (YYYY-MM) or null.
const FILTERS = `($2::uuid IS NULL OR t.wedding_id = $2)
                 AND ($3::text IS NULL OR to_char(t.worked_on, 'YYYY-MM') = $3)`;

/**
 * The weddings a person can log time on, active ones first, with their hourly rate there.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, archived: boolean, rate: number|null}>>}
 */
const findTimeWeddings = async (userId) => {
    const result = await db.query(
        `SELECT id, name, archived_at IS NOT NULL AS archived, hourly_rate::float AS rate
         FROM (${MY_WEDDINGS}) mine ORDER BY archived_at IS NOT NULL, lower(name);`,
        [userId]
    );
    return result.rows;
};

/**
 * A person's time entries, newest day first.
 * @param {string} userId
 * @param {{weddingId?: string|null, month?: string|null}} [filters] - month as YYYY-MM.
 * @returns {Promise<Array<{id: string, wedding_id: string, wedding_name: string, worked_on: string, minutes: number, note: string|null}>>}
 */
const findTimeEntries = async (userId, { weddingId = null, month = null } = {}) => {
    const result = await db.query(
        `SELECT t.id, t.wedding_id, mine.name AS wedding_name, to_char(t.worked_on, 'YYYY-MM-DD') AS worked_on,
                t.minutes, t.note
         FROM time_entries t JOIN (${MY_WEDDINGS}) mine ON mine.id = t.wedding_id
         WHERE t.user_id = $1 AND ${FILTERS}
         ORDER BY t.worked_on DESC, t.created_at DESC;`,
        [userId, weddingId, month]
    );
    return result.rows;
};

/**
 * Minutes per wedding over the same filters, with the amount to bill where a rate is set
 * (worked out in the database, rounded to the cent).
 * @param {string} userId
 * @param {{weddingId?: string|null, month?: string|null}} [filters]
 * @returns {Promise<Array<{wedding_id: string, wedding_name: string, minutes: number, rate: number|null, amount: number|null}>>}
 */
const findTimeTotals = async (userId, { weddingId = null, month = null } = {}) => {
    const result = await db.query(
        `SELECT t.wedding_id, mine.name AS wedding_name, SUM(t.minutes)::int AS minutes,
                mine.hourly_rate::float AS rate,
                ROUND(SUM(t.minutes) * mine.hourly_rate / 60, 2)::float AS amount
         FROM time_entries t JOIN (${MY_WEDDINGS}) mine ON mine.id = t.wedding_id
         WHERE t.user_id = $1 AND ${FILTERS}
         GROUP BY t.wedding_id, mine.name, mine.hourly_rate
         ORDER BY lower(mine.name);`,
        [userId, weddingId, month]
    );
    return result.rows;
};

/**
 * The months (YYYY-MM) a person has logged time in, newest first.
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
const findTimeMonths = async (userId) => {
    const result = await db.query(
        `SELECT DISTINCT to_char(worked_on, 'YYYY-MM') AS month FROM time_entries
         WHERE user_id = $1 ORDER BY month DESC;`,
        [userId]
    );
    return result.rows.map((row) => row.month);
};

/**
 * Logs time on a wedding, only if the person is a (non-vendor) member of it.
 * @param {string} userId
 * @param {{weddingId: string, workedOn: string, minutes: number, note: string|null}} data
 * @returns {Promise<{id: string}|null>} null when the wedding is not one of theirs.
 * @throws {Error} 23514 (check_violation) if minutes is outside 1–1440 (the validator prevents it).
 */
const createTimeEntry = async (userId, { weddingId, workedOn, minutes, note }) => {
    const result = await db.query(
        `INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes, note)
         SELECT $2, $1, $3, $4, $5
         WHERE EXISTS (SELECT 1 FROM wedding_members WHERE user_id = $1 AND wedding_id = $2 AND role <> 'vendor')
         RETURNING id;`,
        [userId, weddingId, workedOn, minutes, note]
    );
    return result.rows[0] ?? null;
};

/**
 * Deletes one of the person's own entries.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
const deleteTimeEntry = async (id, userId) => {
    const result = await db.query(`DELETE FROM time_entries WHERE id = $1 AND user_id = $2;`, [id, userId]);
    return result.rowCount > 0;
};

/**
 * Sets or clears (null) the person's hourly rate for a wedding they are a non-vendor member of.
 * @param {string} userId
 * @param {string} weddingId
 * @param {number|null} rate
 * @returns {Promise<boolean>} false when the wedding is not one of theirs.
 */
const setHourlyRate = async (userId, weddingId, rate) => {
    const result = await db.query(
        `UPDATE wedding_members SET hourly_rate = $3 WHERE user_id = $1 AND wedding_id = $2 AND role <> 'vendor';`,
        [userId, weddingId, rate]
    );
    return result.rowCount > 0;
};

export {
    findTimeWeddings,
    findTimeEntries,
    findTimeTotals,
    findTimeMonths,
    createTimeEntry,
    deleteTimeEntry,
    setHourlyRate
};
