import db from './db.js';
import { PICKABLE } from './cost-codes.js';

// New time goes only on weddings the planner is a member of, never one where they are a vendor.
const IS_MEMBER = `EXISTS (SELECT 1 FROM wedding_members wm
                           WHERE wm.wedding_id = w.id AND wm.user_id = $1 AND wm.role <> 'vendor')`;
// Weddings they have logged time on stay listed after they leave, so the work can still be billed.
const HAS_ENTRIES = `EXISTS (SELECT 1 FROM time_entries te WHERE te.wedding_id = w.id AND te.user_id = $1)`;
// Filters shared by the list and the totals: $2 one wedding or null, $3 a month (YYYY-MM) or null.
const FILTERS = `($2::uuid IS NULL OR t.wedding_id = $2)
                 AND ($3::text IS NULL OR to_char(t.worked_on, 'YYYY-MM') = $3)`;

/**
 * The weddings a person can log time on (member: true), and those they have left but logged
 * time on, with their hourly rate on each; current ones first.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, archived: boolean, member: boolean, rate: number|null}>>}
 */
const findTimeWeddings = async (userId) => {
    const result = await db.query(
        `SELECT w.id, w.name, w.archived_at IS NOT NULL AS archived, ${IS_MEMBER} AS member, r.rate::float AS rate
         FROM weddings w LEFT JOIN time_rates r ON r.wedding_id = w.id AND r.user_id = $1
         WHERE ${IS_MEMBER} OR ${HAS_ENTRIES}
         ORDER BY ${IS_MEMBER} DESC, w.archived_at IS NOT NULL, lower(w.name);`,
        [userId]
    );
    return result.rows;
};

/**
 * A person's time entries, newest day first.
 * @param {string} userId
 * @param {{weddingId?: string|null, month?: string|null}} [filters] - month as YYYY-MM.
 * @returns {Promise<Array<{id: string, wedding_id: string, wedding_name: string, worked_on: string, minutes: number, note: string|null, cost_code_name: string|null, rate: number|null}>>}
 *   cost_code_name and rate: the service picked and its rate when the time was logged.
 */
const findTimeEntries = async (userId, { weddingId = null, month = null } = {}) => {
    const result = await db.query(
        `SELECT t.id, t.wedding_id, w.name AS wedding_name, to_char(t.worked_on, 'YYYY-MM-DD') AS worked_on,
                t.minutes, t.note, t.cost_code_name, t.rate::float AS rate
         FROM time_entries t JOIN weddings w ON w.id = t.wedding_id
         WHERE t.user_id = $1 AND ${FILTERS}
         ORDER BY t.worked_on DESC, t.created_at DESC;`,
        [userId, weddingId, month]
    );
    return result.rows;
};

/**
 * Minutes per wedding over the same filters, with the amount to bill (worked out in NUMERIC in
 * the database, rounded to the cent). Each entry is priced at the cost code rate copied when it
 * was logged, or else the planner's hourly rate for the wedding; amount is null when no entry
 * has a price, and unpriced_minutes counts the minutes left out of it.
 * @param {string} userId
 * @param {{weddingId?: string|null, month?: string|null}} [filters]
 * @returns {Promise<Array<{wedding_id: string, wedding_name: string, member: boolean, minutes: number, rate: number|null, amount: number|null, unpriced_minutes: number}>>}
 */
const findTimeTotals = async (userId, { weddingId = null, month = null } = {}) => {
    const result = await db.query(
        `SELECT t.wedding_id, w.name AS wedding_name, ${IS_MEMBER} AS member, SUM(t.minutes)::int AS minutes,
                r.rate::float AS rate, ROUND(SUM(t.minutes * COALESCE(t.rate, r.rate)) / 60, 2)::float AS amount,
                COALESCE(SUM(t.minutes) FILTER (WHERE COALESCE(t.rate, r.rate) IS NULL), 0)::int AS unpriced_minutes
         FROM time_entries t JOIN weddings w ON w.id = t.wedding_id
              LEFT JOIN time_rates r ON r.wedding_id = t.wedding_id AND r.user_id = $1
         WHERE t.user_id = $1 AND ${FILTERS}
         GROUP BY t.wedding_id, w.id, w.name, r.rate
         ORDER BY lower(w.name);`,
        [userId, weddingId, month]
    );
    return result.rows;
};

/**
 * Minutes per month and wedding over a run of months, priced as findTimeTotals prices them, for
 * the business view's month drill-downs (one query for every month the page shows).
 * @param {string} userId
 * @param {string} fromMonth - YYYY-MM, included.
 * @param {string} toMonth - YYYY-MM, included.
 * @returns {Promise<Array<{month: string, wedding_id: string, wedding_name: string, minutes: number, amount: number|null, unpriced_minutes: number}>>}
 */
const findTimeTotalsByMonth = async (userId, fromMonth, toMonth) => {
    const result = await db.query(
        `SELECT to_char(t.worked_on, 'YYYY-MM') AS month, t.wedding_id, w.name AS wedding_name,
                SUM(t.minutes)::int AS minutes,
                ROUND(SUM(t.minutes * COALESCE(t.rate, r.rate)) / 60, 2)::float AS amount,
                COALESCE(SUM(t.minutes) FILTER (WHERE COALESCE(t.rate, r.rate) IS NULL), 0)::int AS unpriced_minutes
         FROM time_entries t JOIN weddings w ON w.id = t.wedding_id
              LEFT JOIN time_rates r ON r.wedding_id = t.wedding_id AND r.user_id = $1
         WHERE t.user_id = $1 AND t.worked_on >= $2::date AND t.worked_on < $3::date + INTERVAL '1 month'
         GROUP BY 1, t.wedding_id, w.id, w.name
         ORDER BY 1, lower(w.name);`,
        [userId, `${fromMonth}-01`, `${toMonth}-01`]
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
 * A person's logged time per month over a run of months, with how many weddings they logged time
 * on in each, for the business view's bandwidth average. Months with no time are absent.
 * worked_on is a calendar day, so a month's entries are exactly those dated in it.
 * @param {string} userId
 * @param {string} fromMonth - YYYY-MM, first month included.
 * @param {string} toMonth - YYYY-MM, last month included.
 * @returns {Promise<Array<{month: string, minutes: number, weddings: number}>>}
 */
const findMonthlyTime = async (userId, fromMonth, toMonth) => {
    const result = await db.query(
        `SELECT to_char(worked_on, 'YYYY-MM') AS month, SUM(minutes)::int AS minutes,
                COUNT(DISTINCT wedding_id)::int AS weddings
         FROM time_entries
         WHERE user_id = $1 AND worked_on >= $2::date AND worked_on < $3::date + INTERVAL '1 month'
         GROUP BY 1 ORDER BY 1;`,
        [userId, `${fromMonth}-01`, `${toMonth}-01`]
    );
    return result.rows;
};

/**
 * Logs time on a wedding, only if the person is a (non-vendor) member of it. With a cost code,
 * the entry keeps a copy of the code's name and rate as they are now, so later changes to the
 * code never change what this time is worth.
 * @param {string} userId
 * @param {{weddingId: string, workedOn: string, minutes: number, note: string|null, costCodeId?: string|null}} data
 * @returns {Promise<{id: string}|null>} null when the wedding, or the code, is not one of theirs.
 * @throws {Error} 23514 (check_violation) if minutes is outside 1–1440 (the validator prevents it).
 */
const createTimeEntry = async (userId, { weddingId, workedOn, minutes, note, costCodeId = null }) => {
    // The code is read in the same statement, so the copy is the rate at the moment of logging.
    const result = await db.query(
        `INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes, note, cost_code_id, cost_code_name, rate)
         SELECT $2, $1, $3, $4, $5, c.id, c.name, c.rate
         FROM (SELECT 1) AS one LEFT JOIN cost_codes c ON c.id = $6 AND ${PICKABLE}
         WHERE EXISTS (SELECT 1 FROM wedding_members WHERE user_id = $1 AND wedding_id = $2 AND role <> 'vendor')
           AND ($6::uuid IS NULL OR c.id IS NOT NULL)
         RETURNING id;`,
        [userId, weddingId, workedOn, minutes, note, costCodeId]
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
 * Sets or clears (null) the person's hourly rate for a wedding they are a non-vendor member of,
 * or have logged time on.
 * @param {string} userId
 * @param {string} weddingId
 * @param {number|null} rate
 * @returns {Promise<boolean>} false when the wedding is not one of theirs.
 * @throws {Error} 22003 (numeric_value_out_of_range) above NUMERIC(12,2) (the validator prevents it).
 */
const setHourlyRate = async (userId, weddingId, rate) => {
    const result = await db.query(
        `INSERT INTO time_rates (user_id, wedding_id, rate)
         SELECT $1, w.id, $3 FROM weddings w WHERE w.id = $2 AND (${IS_MEMBER} OR ${HAS_ENTRIES})
         ON CONFLICT (user_id, wedding_id) DO UPDATE SET rate = EXCLUDED.rate;`,
        [userId, weddingId, rate]
    );
    return result.rowCount > 0;
};

export {
    findTimeWeddings,
    findTimeEntries,
    findTimeTotals,
    findTimeTotalsByMonth,
    findTimeMonths,
    findMonthlyTime,
    createTimeEntry,
    deleteTimeEntry,
    setHourlyRate
};
