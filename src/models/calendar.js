import { COUNTED_STATUS } from '../constants.js';
import db from './db.js';

// Every query below starts from the person's memberships, so another wedding never appears. A
// wedding where they are only a vendor is left out: vendors see no tasks, money or guests.
const MY_WEDDINGS = `SELECT w.id, w.name, w.wedding_date, wm.role, w.planner_managed, w.time_zone
                     FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
                     WHERE wm.user_id = $1 AND wm.role <> 'vendor' AND ($4::uuid IS NULL OR w.id = $4)`;
// A planner whose plan ended changes nothing on the planner side of a planner wedding
// (middleware/wedding.js does the same for the wedding's own pages); its couple still can.
const plannerSideFilter = (alias, roleAlias, param) =>
    `(${param} OR NOT (${alias}.planner_managed AND ${roleAlias}.role IN ('owner', 'editor')))`;
// The calendar leaves archived weddings out unless one is picked; search still finds them.
const ACTIVE = `AND (w.archived_at IS NULL OR w.id = $4)`;

/**
 * Everything dated between two days (inclusive) for a person: across their weddings, wedding days,
 * open tasks, unpaid payments of booked vendors (the Payments due rule), open decisions,
 * appointments and hotel booking deadlines; and their own events (only when no wedding is picked).
 * @param {string} userId
 * @param {string} from - YYYY-MM-DD.
 * @param {string} to - YYYY-MM-DD.
 * @param {{weddingId?: string|null, editRoles?: string[]}} [options] - weddingId: only this wedding
 *   (ignored unless the person belongs to it); editRoles: roles that may change a wedding's appointments.
 * @returns {Promise<Array<{kind: 'wedding'|'task'|'payment'|'decision'|'appointment'|'hotel'|'event', id: string, day: string, title: string, wedding_id: string|null, wedding_name: string|null, amount: string|null, time: string|null, end_time: string|null, location: string|null, editable: boolean, time_zone: string|null, created_at: Date|null, updated_at: Date|null}>>}
 *   created_at/updated_at: for calendar apps' SEQUENCE and LAST-MODIFIED (null for the wedding day; hotel blocks keep no edit time).
 *   time_zone: the wedding's own zone (null: the app's zone, and always null for personal events).
 */
const findCalendarEntries = async (
    userId,
    from,
    to,
    { weddingId = null, editRoles = [], plannerSideWrites = true } = {}
) => {
    const result = await db.query(
        `WITH mine AS (${MY_WEDDINGS} ${ACTIVE})
         SELECT 'wedding' AS kind, m.id, to_char(m.wedding_date, 'YYYY-MM-DD') AS day, m.name AS title,
                m.id AS wedding_id, m.name AS wedding_name, NULL::numeric AS amount, 0 AS ord,
                NULL::text AS time, NULL::text AS end_time, NULL::text AS location, false AS editable,
                m.time_zone, NULL::timestamptz AS created_at, NULL::timestamptz AS updated_at
         FROM mine m WHERE m.wedding_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'task', t.id, to_char(t.due_date, 'YYYY-MM-DD'), t.text, m.id, m.name, NULL, 1, NULL, NULL, NULL, false,
                m.time_zone, t.created_at, t.updated_at
         FROM checklist_tasks t JOIN mine m ON m.id = t.wedding_id
         WHERE NOT t.done AND t.due_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'payment', p.id, to_char(p.due_date, 'YYYY-MM-DD'), v.name || ': ' || p.label, m.id, m.name, p.amount, 2,
                NULL, NULL, NULL, false, m.time_zone, p.created_at, p.updated_at
         FROM vendor_payments p
         JOIN vendors v ON v.id = p.vendor_id AND v.wedding_id = p.wedding_id
         JOIN mine m ON m.id = p.wedding_id
         WHERE p.paid_on IS NULL AND v.status = $5 AND p.due_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'decision', d.id, to_char(d.due_date, 'YYYY-MM-DD'), d.title, m.id, m.name, NULL, 3, NULL, NULL, NULL, false,
                m.time_zone, d.created_at, d.updated_at
         FROM decisions d JOIN mine m ON m.id = d.wedding_id
         WHERE d.status = 'open' AND d.due_date BETWEEN $2 AND $3
         UNION ALL
         SELECT 'appointment', a.id, to_char(a.starts_on, 'YYYY-MM-DD'), a.title, m.id, m.name, NULL, 4,
                to_char(a.starts_at, 'HH24:MI'), to_char(a.ends_at, 'HH24:MI'), a.location,
                m.role = ANY($6::text[]) AND ${plannerSideFilter('m', 'm', '$7::boolean')}, m.time_zone,
                a.created_at, a.updated_at
         FROM appointments a JOIN mine m ON m.id = a.wedding_id
         WHERE a.starts_on BETWEEN $2 AND $3
         UNION ALL
         SELECT 'event', e.id, to_char(e.starts_on, 'YYYY-MM-DD'), e.title, NULL, NULL, NULL, 4,
                to_char(e.starts_at, 'HH24:MI'), to_char(e.ends_at, 'HH24:MI'), e.location, true, NULL,
                e.created_at, e.updated_at
         FROM calendar_events e
         WHERE e.user_id = $1 AND $4::uuid IS NULL AND e.starts_on BETWEEN $2 AND $3
         UNION ALL
         SELECT 'hotel', h.id, to_char(h.book_by, 'YYYY-MM-DD'), h.name, m.id, m.name, NULL, 5, NULL, NULL, NULL, false,
                m.time_zone, h.created_at, NULL
         FROM hotel_blocks h JOIN mine m ON m.id = h.wedding_id
         WHERE h.book_by BETWEEN $2 AND $3
         ORDER BY day, ord, time NULLS LAST, wedding_name NULLS FIRST, title;`,
        [userId, from, to, weddingId, COUNTED_STATUS, editRoles, plannerSideWrites]
    );
    return result.rows.map(({ ord: _ord, ...row }) => row);
};

/**
 * The active weddings a person may add appointments to.
 * @param {string} userId
 * @param {string[]} editRoles - Roles that may change a wedding's appointments.
 * @param {{plannerSideWrites?: boolean}} [options] - False for a planner whose plan ended: planner weddings where they plan are left out.
 * @returns {Promise<Array<{id: string, name: string}>>}
 */
const findEditableWeddings = async (userId, editRoles, { plannerSideWrites = true } = {}) => {
    const result = await db.query(
        `SELECT w.id, w.name FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
         WHERE wm.user_id = $1 AND wm.role = ANY($2::text[]) AND w.archived_at IS NULL
           AND ${plannerSideFilter('w', 'wm', '$3::boolean')}
         ORDER BY w.wedding_date NULLS LAST, w.name, w.id;`,
        [userId, editRoles, plannerSideWrites]
    );
    return result.rows;
};

const EVENT_COLUMNS = `id, title, to_char(starts_on, 'YYYY-MM-DD') AS starts_on, to_char(starts_at, 'HH24:MI') AS starts_at,
    to_char(ends_at, 'HH24:MI') AS ends_at, location, notes, created_at, updated_at`;

/**
 * One of a person's own events.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<{id: string, title: string, starts_on: string, starts_at: string|null, ends_at: string|null, location: string|null, notes: string|null}|null>}
 */
const findCalendarEvent = async (id, userId) => {
    const result = await db.query(`SELECT ${EVENT_COLUMNS} FROM calendar_events WHERE id = $1 AND user_id = $2;`, [
        id,
        userId
    ]);
    return result.rows[0] ?? null;
};

const eventParams = (v) => [v.title, v.startsOn, v.startsAt, v.endsAt, v.location, v.notes];

/**
 * Adds a personal event.
 * @param {string} userId
 * @param {{title: string, startsOn: string, startsAt: string|null, endsAt: string|null, location: string|null, notes: string|null}} values - From validateCalendarEvent.
 * @returns {Promise<{id: string, title: string}>}
 */
const createCalendarEvent = async (userId, values) => {
    const result = await db.query(
        `INSERT INTO calendar_events (user_id, title, starts_on, starts_at, ends_at, location, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, title;`,
        [userId, ...eventParams(values)]
    );
    return result.rows[0];
};

/**
 * Replaces a personal event's details, if it is theirs.
 * @param {string} id
 * @param {string} userId
 * @param {object} values - As for createCalendarEvent.
 * @returns {Promise<{id: string, title: string}|null>}
 */
const updateCalendarEvent = async (id, userId, values) => {
    const result = await db.query(
        `UPDATE calendar_events SET title = $3, starts_on = $4, starts_at = $5, ends_at = $6, location = $7, notes = $8,
                updated_at = NOW()
         WHERE id = $1 AND user_id = $2 RETURNING id, title;`,
        [id, userId, ...eventParams(values)]
    );
    return result.rows[0] ?? null;
};

/**
 * Deletes a personal event, if it is theirs.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
const deleteCalendarEvent = async (id, userId) => {
    const result = await db.query('DELETE FROM calendar_events WHERE id = $1 AND user_id = $2;', [id, userId]);
    return result.rowCount === 1;
};

/**
 * An appointment the person may change from the calendar (in a wedding where their role is one
 * of editRoles), with its wedding. Archived weddings count: their appointments are still shown.
 * @param {string} id
 * @param {string} userId
 * @param {string[]} editRoles
 * @param {{plannerSideWrites?: boolean}} [options] - As for findEditableWeddings.
 * @returns {Promise<{id: string, title: string, starts_on: string, starts_at: string|null, ends_at: string|null, location: string|null, attendees: string|null, notes: string|null, vendor_id: string|null, wedding_id: string, wedding_name: string}|null>}
 */
const findEditableAppointment = async (id, userId, editRoles, { plannerSideWrites = true } = {}) => {
    const result = await db.query(
        `SELECT a.id, a.title, to_char(a.starts_on, 'YYYY-MM-DD') AS starts_on, to_char(a.starts_at, 'HH24:MI') AS starts_at,
                to_char(a.ends_at, 'HH24:MI') AS ends_at, a.location, a.attendees, a.notes, a.vendor_id,
                w.id AS wedding_id, w.name AS wedding_name
         FROM appointments a
         JOIN weddings w ON w.id = a.wedding_id
         JOIN wedding_members wm ON wm.wedding_id = w.id AND wm.user_id = $2 AND wm.role = ANY($3::text[])
         WHERE a.id = $1 AND ${plannerSideFilter('w', 'wm', '$4::boolean')};`,
        [id, userId, editRoles, plannerSideWrites]
    );
    return result.rows[0] ?? null;
};

/**
 * The person whose calendar feed has this token, while sync is on.
 * @param {string} token - Already checked with isCalendarToken.
 * @returns {Promise<{id: string, language: string}|null>}
 */
const findCalendarFeedOwner = async (token) => {
    const result = await db.query('SELECT id, language FROM users WHERE calendar_token = $1 AND calendar_sync_on;', [
        token
    ]);
    return result.rows[0] ?? null;
};

/**
 * The token of a person's calendar feed.
 * @param {string} userId
 * @returns {Promise<string|null>} Null while sync is off.
 */
const findCalendarToken = async (userId) => {
    const result = await db.query(
        'SELECT CASE WHEN calendar_sync_on THEN calendar_token END AS token FROM users WHERE id = $1;',
        [userId]
    );
    return result.rows[0]?.token ?? null;
};

/**
 * Turns a person's calendar feed on (with the link it had before, if any), gives it a new link
 * (the old one stops working), or turns it off (its link is kept for when it comes back on).
 * @param {string} userId
 * @param {'on'|'new'|'off'} action
 * @param {string} newToken - A fresh random token, used by 'new', and by 'on' the first time.
 * @returns {Promise<void>}
 * @throws {Error} 23505 (unique_violation) in the near-impossible case the random token is taken.
 */
const setCalendarSync = async (userId, action, newToken) => {
    const changes = {
        on: 'calendar_sync_on = true, calendar_token = COALESCE(calendar_token, $2)',
        new: 'calendar_token = $2',
        off: 'calendar_sync_on = false'
    };
    const params = action === 'off' ? [userId] : [userId, newToken];
    await db.query(`UPDATE users SET ${changes[action]} WHERE id = $1;`, params);
};

/** Escapes LIKE wildcards so a search for "100%" matches the text "100%". */
const likePattern = (query) => `%${query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

/**
 * Case-insensitive "contains" search over the person's weddings.
 * @param {string} userId
 * @param {string} query - Already trimmed and long enough.
 * @param {number} limit - Results per kind.
 * @returns {Promise<Array<{kind: 'guest'|'vendor'|'task'|'decision'|'schedule'|'appointment', id: string, title: string, wedding_id: string, wedding_name: string}>>}
 */
const searchWeddings = async (userId, query, limit) => {
    const kinds = [
        ['guest', 'guests', 'name'],
        ['vendor', 'vendors', 'name'],
        ['task', 'checklist_tasks', 'text'],
        ['decision', 'decisions', 'title'],
        ['schedule', 'schedule_items', 'title'],
        ['appointment', 'appointments', 'title']
    ];
    // Table and column names come from the fixed list above, never from input.
    const parts = kinds.map(
        ([
            kind,
            table,
            column
        ]) => `(SELECT '${kind}' AS kind, x.id, x.${column} AS title, m.id AS wedding_id, m.name AS wedding_name
          FROM ${table} x JOIN mine m ON m.id = x.wedding_id
          WHERE x.${column} ILIKE $2 ESCAPE '\\'
          ORDER BY m.name, x.${column}
          LIMIT $3)`
    );
    const result = await db.query(`WITH mine AS (${MY_WEDDINGS}) ${parts.join(' UNION ALL ')};`, [
        userId,
        likePattern(query),
        limit,
        null
    ]);
    return result.rows;
};

export {
    findCalendarEntries,
    searchWeddings,
    findEditableWeddings,
    findCalendarEvent,
    createCalendarEvent,
    updateCalendarEvent,
    deleteCalendarEvent,
    findEditableAppointment,
    findCalendarFeedOwner,
    findCalendarToken,
    setCalendarSync
};
