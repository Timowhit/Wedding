import db, { withTransaction } from './db.js';
import { zoneDays } from '../utils/today.js';

/** Roles a member can have. Must match the CHECK constraint on wedding_members.role. */
const MEMBER_ROLES = Object.freeze(['owner', 'editor', 'client', 'viewer']);
/** Roles an owner may give someone else in a couple's own wedding (there is exactly one owner). */
const ASSIGNABLE_ROLES = Object.freeze(['editor', 'viewer']);
/** In a planner wedding the couple join as clients and assistants as editors. */
const PLANNER_ASSIGNABLE_ROLES = Object.freeze(['client', 'editor', 'viewer']);

/**
 * Roles the owner may give others in this wedding. Couples' own weddings never offer `client`,
 * so couples never meet planner wording.
 * @param {{planner_managed?: boolean}} wedding
 * @returns {readonly string[]}
 */
const assignableRoles = (wedding) => (wedding?.planner_managed ? PLANNER_ASSIGNABLE_ROLES : ASSIGNABLE_ROLES);

const DEFAULT_WEDDING_NAME = 'Our Wedding';

/**
 * Every wedding the user belongs to, owned weddings first, then by join date.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, wedding_date: Date|null, planner_managed: boolean, theme_colors: string|null, archived_at: Date|null, role: string, vendor_id: string|null, rsvp_closes_on: string|null, time_zone: string|null}>>}
 */
const findWeddingsForUser = async (userId) => {
    const result = await db.query(
        `SELECT w.id, w.name, w.wedding_date, w.planner_managed, w.theme_colors, w.archived_at, wm.role, wm.vendor_id,
                to_char(w.rsvp_closes_on, 'YYYY-MM-DD') AS rsvp_closes_on, w.time_zone,
                COALESCE((SELECT o.assistants_void_invoices FROM wedding_members om JOIN users o ON o.id = om.user_id
                          WHERE om.wedding_id = w.id AND om.role = 'owner' LIMIT 1), true) AS assistants_void_invoices
         FROM weddings w
         JOIN wedding_members wm ON wm.wedding_id = w.id
         WHERE wm.user_id = $1
         ORDER BY (wm.role = 'owner') DESC, wm.joined_at ASC, w.id ASC;`,
        [userId]
    );
    return result.rows;
};

/**
 * One wedding with the user's role in it, or null if the user is not a member.
 * This is the access check every wedding page relies on.
 * @param {string} weddingId
 * @param {string} userId
 * @returns {Promise<{id: string, name: string, wedding_date: Date|null, planner_managed: boolean, theme_colors: string|null, archived_at: Date|null, role: string, vendor_id: string|null, rsvp_closes_on: string|null, time_zone: string|null, assistants_void_invoices: boolean}|null>}
 */
const findWeddingForMember = async (weddingId, userId) => {
    const result = await db.query(
        `SELECT w.id, w.name, w.wedding_date, w.planner_managed, w.theme_colors, w.archived_at, wm.role, wm.vendor_id,
                to_char(w.rsvp_closes_on, 'YYYY-MM-DD') AS rsvp_closes_on, w.time_zone,
                COALESCE((SELECT o.assistants_void_invoices FROM wedding_members om JOIN users o ON o.id = om.user_id
                          WHERE om.wedding_id = w.id AND om.role = 'owner' LIMIT 1), true) AS assistants_void_invoices
         FROM weddings w
         JOIN wedding_members wm ON wm.wedding_id = w.id
         WHERE w.id = $1 AND wm.user_id = $2;`,
        [weddingId, userId]
    );
    return result.rows[0] ?? null;
};

/**
 * Creates a wedding and makes the creator its owner, atomically.
 * @param {string} userId
 * @param {{name?: string, weddingDate?: string|null, timeZone?: string|null}} values - Already validated;
 *   a null time zone means the app's zone (APP_TIME_ZONE).
 * @param {import('pg').PoolClient} [client] - Join an existing transaction instead of starting one.
 * @returns {Promise<{id: string, name: string, wedding_date: Date|null, time_zone: string|null, role: 'owner'}>}
 */
const createWedding = async (userId, { name, weddingDate = null, timeZone = null }, client) => {
    const insert = async (tx) => {
        const created = await tx.query(
            `INSERT INTO weddings (name, wedding_date, time_zone, created_by)
             VALUES ($1, $2, $3, $4)
             RETURNING id, name, wedding_date, time_zone;`,
            [name || DEFAULT_WEDDING_NAME, weddingDate, timeZone, userId]
        );
        const wedding = created.rows[0];
        await tx.query(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'owner');`, [
            wedding.id,
            userId
        ]);
        return { ...wedding, role: 'owner' };
    };
    return client ? insert(client) : withTransaction(insert);
};

/**
 * Saves the wedding's details (Settings).
 * @param {string} id
 * @param {{name: string, weddingDate: string|null, timeZone: string|null}} values - Already validated;
 *   null clears the date; a null time zone means the app's zone (APP_TIME_ZONE).
 * @returns {Promise<Object|null>} The updated wedding, or null if it no longer exists.
 */
const updateWedding = async (id, { name, weddingDate, timeZone = null }) => {
    const result = await db.query(
        `UPDATE weddings SET name = $2, wedding_date = $3, time_zone = $4 WHERE id = $1
         RETURNING id, name, wedding_date, time_zone;`,
        [id, name, weddingDate, timeZone]
    );
    return result.rows[0] ?? null;
};

/**
 * Saves only the wedding date (the dashboard's date form).
 * @param {string} id
 * @param {string|null} weddingDate
 * @returns {Promise<void>}
 */
const updateWeddingDate = async (id, weddingDate) => {
    await db.query('UPDATE weddings SET wedding_date = $2 WHERE id = $1;', [id, weddingDate]);
};

/**
 * Everyone in a wedding, owner first.
 * @param {string} weddingId
 * @returns {Promise<Array<{user_id: string, email: string, display_name: string|null, avatar_url: string|null, role: string, joined_at: Date, agency_id: string|null}>>} `agency_id` is set for a co-planner added from the owner's company.
 */
const findMembers = async (weddingId) => {
    const result = await db.query(
        `SELECT u.id AS user_id, u.email, u.display_name, u.avatar_url, wm.role, wm.joined_at, wm.agency_id,
                wm.vendor_id, v.name AS vendor_name
         FROM wedding_members wm
         JOIN users u ON u.id = wm.user_id
         LEFT JOIN vendors v ON v.id = wm.vendor_id AND v.wedding_id = wm.wedding_id
         WHERE wm.wedding_id = $1
         ORDER BY (wm.role = 'owner') DESC, wm.joined_at ASC;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * @param {string} weddingId
 * @returns {Promise<number>} How many people (owner included) plan the wedding; vendors are not counted.
 */
const countMembers = async (weddingId) => {
    const result = await db.query(
        "SELECT COUNT(*) AS total FROM wedding_members WHERE wedding_id = $1 AND role <> 'vendor';",
        [weddingId]
    );
    return Number(result.rows[0].total);
};

/**
 * Adds a member. An existing membership is left untouched (accepting an invite never
 * changes, and in particular never downgrades, a role the user already has).
 * @param {string} weddingId
 * @param {string} userId
 * @param {'editor'|'client'|'viewer'|'vendor'} role
 * @param {import('pg').PoolClient|typeof db} [client]
 * @param {string|null} [vendorId] - For 'vendor': the vendor entry (of this wedding) they are.
 * @returns {Promise<boolean>} True when a new membership was created.
 */
const addMember = async (weddingId, userId, role, client = db, vendorId = null) => {
    const result = await client.query(
        `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (wedding_id, user_id) DO NOTHING;`,
        [weddingId, userId, role, role === 'vendor' ? vendorId : null]
    );
    return result.rowCount > 0;
};

/**
 * Changes a non-owner member's role. The owner row can never be changed here, and neither can a
 * vendor's: a vendor stays linked to their vendor entry (remove them and invite again instead).
 * @param {string} weddingId
 * @param {string} userId
 * @param {'editor'|'client'|'viewer'} role
 * @returns {Promise<boolean>} False when there is no such member (or it is the owner or a vendor).
 */
const updateMemberRole = async (weddingId, userId, role) => {
    const result = await db.query(
        `UPDATE wedding_members SET role = $3
         WHERE wedding_id = $1 AND user_id = $2 AND role NOT IN ('owner', 'vendor');`,
        [weddingId, userId, role]
    );
    return result.rowCount > 0;
};

/**
 * Removes a non-owner member (used both by the owner and by a member leaving).
 * @param {string} weddingId
 * @param {string} userId
 * @returns {Promise<boolean>} False when there is no such non-owner member.
 */
const removeMember = async (weddingId, userId) => {
    const result = await db.query(
        `DELETE FROM wedding_members WHERE wedding_id = $1 AND user_id = $2 AND role <> 'owner';`,
        [weddingId, userId]
    );
    return result.rowCount > 0;
};

/**
 * Deletes a wedding and everything in it, unless it holds records kept for billing: invoices
 * (numbered in the planner's sequence) or anyone's logged time (which belongs to each planner and
 * is kept so the work can still be billed). Then the wedding is kept with them.
 * The wedding row is locked first, so an invoice or time entry added at the same moment either
 * blocks the delete or waits for it; it is never removed by it.
 * @param {string} weddingId
 * @returns {Promise<'deleted'|'hasInvoices'|'hasTime'|'missing'>}
 */
const deleteWedding = (weddingId) =>
    withTransaction(async (client) => {
        const locked = await client.query('SELECT id FROM weddings WHERE id = $1 FOR UPDATE;', [weddingId]);
        if (locked.rowCount === 0) return 'missing';
        const { rows } = await client.query(
            `SELECT EXISTS (SELECT 1 FROM invoices WHERE wedding_id = $1) AS has_invoices,
                    EXISTS (SELECT 1 FROM time_entries WHERE wedding_id = $1) AS has_time;`,
            [weddingId]
        );
        if (rows[0].has_invoices) return 'hasInvoices';
        if (rows[0].has_time) return 'hasTime';
        await client.query('DELETE FROM weddings WHERE id = $1;', [weddingId]);
        return 'deleted';
    });

/**
 * Archives a wedding (archived = true) or brings it back. Archived weddings leave the planner's
 * active lists, the calendar and the reminder emails; nothing is deleted.
 * @param {string} weddingId
 * @param {boolean} archived
 * @returns {Promise<void>}
 */
const setWeddingArchived = async (weddingId, archived) => {
    await db.query(
        `UPDATE weddings SET archived_at = CASE WHEN $2 THEN COALESCE(archived_at, NOW()) END WHERE id = $1;`,
        [weddingId, archived]
    );
};

/**
 * SQL for the day it is where a wedding is (CLD-098), for queries across weddings: the day listed
 * for the wedding's zone in a zoneDays table, or the app's day for a wedding without one.
 * @param {string} weddingId - SQL expression for the wedding's id, such as `p.wedding_id`.
 * @param {string} zones - Placeholder of the zones list, such as `$5`.
 * @param {string} days - Placeholder of the days list.
 * @param {string} today - Placeholder of the app's day.
 * @returns {string}
 */
const weddingDaySql = (weddingId, zones, days, today) =>
    `COALESCE((SELECT z.day FROM weddings zw
               JOIN unnest(${zones}::text[], ${days}::date[]) AS z(zone, day) ON z.zone = zw.time_zone
               WHERE zw.id = ${weddingId}), ${today}::date)`;

/**
 * The day it is in each zone used by a person's weddings, as zoneDays gives it, for weddingDaySql.
 * @param {string} userId
 * @param {string} today - YYYY-MM-DD in the app's zone.
 * @returns {Promise<{zones: string[], days: string[]}>}
 */
const findMemberZoneDays = async (userId, today) => {
    const result = await db.query(
        `SELECT DISTINCT w.time_zone FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
         WHERE wm.user_id = $1 AND w.time_zone IS NOT NULL;`,
        [userId]
    );
    return zoneDays(
        result.rows.map((row) => row.time_zone),
        today
    );
};

export {
    weddingDaySql,
    findMemberZoneDays,
    deleteWedding,
    setWeddingArchived,
    MEMBER_ROLES,
    ASSIGNABLE_ROLES,
    assignableRoles,
    DEFAULT_WEDDING_NAME,
    findWeddingsForUser,
    findWeddingForMember,
    createWedding,
    updateWedding,
    updateWeddingDate,
    findMembers,
    countMembers,
    addMember,
    updateMemberRole,
    removeMember
};
