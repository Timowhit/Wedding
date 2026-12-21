import { randomBytes } from 'node:crypto';
import db, { PG_ERRORS, withTransaction } from './db.js';
import { AGENCY_INVITE_TOKEN_BYTES, AGENCY_SEATS } from '../constants.js';

/**
 * Planning companies (Agency plan, CLD-018). Every query starts from the signed-in person's own
 * membership: no function takes a company id from a request. Being in a company never gives
 * access to anyone's weddings, leads or time; those stay scoped by wedding membership and user_id.
 * The one link is a wedding its owner shares with a colleague (shareWeddingWithColleague), which
 * makes an ordinary editor membership.
 */

// The company the person administers, as a subquery on $1 (their user id).
const ADMINISTERED = `(SELECT agency_id FROM agency_members WHERE user_id = $1 AND role = 'admin')`;

// Run with the company row a planner just left (CTE `gone`): the co-planner memberships that came
// through that company end with it, both theirs in colleagues' weddings and colleagues' in the
// weddings they own. Memberships from an ordinary invite are not touched (agency_id is null).
const DROP_SHARED = `dropped AS (
   DELETE FROM wedding_members wm USING gone
    WHERE wm.agency_id = gone.agency_id AND wm.role <> 'owner'
      AND (wm.user_id = gone.user_id
           OR wm.wedding_id IN (SELECT o.wedding_id FROM wedding_members o
                                 WHERE o.user_id = gone.user_id AND o.role = 'owner'))
 )`;

/**
 * The person's company and their role in it, or null.
 * @param {string} userId
 * @returns {Promise<{id: string, name: string, role: 'admin'|'planner', created_at: Date}|null>}
 */
const findAgencyForUser = async (userId) => {
    const result = await db.query(
        `SELECT ag.id, ag.name, ag.created_at, am.role
           FROM agency_members am JOIN agencies ag ON ag.id = am.agency_id
          WHERE am.user_id = $1;`,
        [userId]
    );
    return result.rows[0] ?? null;
};

/**
 * The members of the person's own company, administrator first. Empty when they are in none.
 * @param {string} userId
 * @returns {Promise<Array<{user_id: string, display_name: string|null, email: string, role: string, joined_at: Date}>>}
 */
const findAgencyMembers = async (userId) => {
    const result = await db.query(
        `SELECT u.id AS user_id, u.display_name, u.email, am.role, am.joined_at
           FROM agency_members am JOIN users u ON u.id = am.user_id
          WHERE am.agency_id = (SELECT agency_id FROM agency_members WHERE user_id = $1)
          ORDER BY am.role = 'admin' DESC, am.joined_at, u.id;`,
        [userId]
    );
    return result.rows;
};

/**
 * The planners of the company the person administers, themselves first, with the hours each can
 * work a month, for the business view's per-planner totals (decision D2: totals only). Empty when
 * the person administers no company, so a member planner never sees the others.
 * @param {string} adminUserId
 * @returns {Promise<Array<{user_id: string, display_name: string|null, email: string, role: string, monthly_hours: number|null}>>}
 */
const findAdministeredPlanners = async (adminUserId) => {
    const result = await db.query(
        `SELECT u.id AS user_id, u.display_name, u.email, am.role, u.monthly_hours
           FROM agency_members am JOIN users u ON u.id = am.user_id
          WHERE am.agency_id = ${ADMINISTERED}
          ORDER BY am.user_id = $1 DESC, am.joined_at, u.id;`,
        [adminUserId]
    );
    return result.rows;
};

/**
 * Pending invites of the company the person administers, newest first (tokens: administrators only).
 * @param {string} adminUserId
 * @returns {Promise<Array<{id: string, invited_email: string, token: string, expires_at: Date, created_at: Date}>>}
 */
const findAgencyInvites = async (adminUserId) => {
    const result = await db.query(
        `SELECT id, invited_email, token, expires_at, created_at
           FROM agency_invites
          WHERE agency_id = ${ADMINISTERED} AND accepted_at IS NULL AND expires_at > NOW()
          ORDER BY created_at DESC;`,
        [adminUserId]
    );
    return result.rows;
};

/**
 * Starts a company with the person as its administrator.
 * @param {string} userId
 * @param {string} name - Already validated.
 * @returns {Promise<{id: string, name: string}|null>} Null when the person is already in a company.
 */
const createAgency = async (userId, name) => {
    try {
        return await withTransaction(async (client) => {
            const agency = (
                await client.query(`INSERT INTO agencies (name, created_by) VALUES ($1, $2) RETURNING id, name;`, [
                    name,
                    userId
                ])
            ).rows[0];
            await client.query(`INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'admin');`, [
                agency.id,
                userId
            ]);
            return agency;
        });
    } catch (error) {
        // agency_members_user_key: one company per person, also when two requests race.
        if (error.code === PG_ERRORS.UNIQUE_VIOLATION) return null;
        throw error;
    }
};

/**
 * Renames the company the person administers.
 * @param {string} adminUserId
 * @param {string} name - Already validated.
 * @returns {Promise<boolean>} False when they administer none.
 */
const renameAgency = async (adminUserId, name) => {
    const result = await db.query(`UPDATE agencies SET name = $2 WHERE id = ${ADMINISTERED};`, [adminUserId, name]);
    return result.rowCount > 0;
};

/**
 * Invites a planner by email to the company the person administers. An earlier pending invite to
 * the same address is replaced, so one address has one live link.
 * @param {string} adminUserId
 * @param {string} email - Already validated and lower-cased.
 * @returns {Promise<{outcome: 'created', invite: {id: string, token: string, invited_email: string, expires_at: Date}}|{outcome: 'member'|'full'|'none'}>}
 *          'member': that address is already in the company; 'full': every seat is taken.
 */
const createAgencyInvite = async (adminUserId, email) =>
    withTransaction(async (client) => {
        const agency = (
            await client.query(`SELECT id FROM agencies WHERE id = ${ADMINISTERED} FOR UPDATE;`, [adminUserId])
        ).rows[0];
        if (!agency) return { outcome: 'none' };
        const members = (
            await client.query(
                `SELECT lower(u.email) AS email FROM agency_members am JOIN users u ON u.id = am.user_id
                  WHERE am.agency_id = $1;`,
                [agency.id]
            )
        ).rows;
        if (members.some((member) => member.email === email)) return { outcome: 'member' };
        if (members.length >= AGENCY_SEATS) return { outcome: 'full' };
        await client.query(
            `DELETE FROM agency_invites WHERE agency_id = $1 AND lower(invited_email) = $2 AND accepted_at IS NULL;`,
            [agency.id, email]
        );
        const invite = (
            await client.query(
                `INSERT INTO agency_invites (agency_id, invited_by, invited_email, token)
                 VALUES ($1, $2, $3, $4) RETURNING id, token, invited_email, expires_at;`,
                [agency.id, adminUserId, email, randomBytes(AGENCY_INVITE_TOKEN_BYTES).toString('base64url')]
            )
        ).rows[0];
        return { outcome: 'created', invite };
    });

/**
 * Withdraws a pending invite of the company the person administers.
 * @param {string} adminUserId
 * @param {string} inviteId
 * @returns {Promise<boolean>} False for an invite of another company, used or unknown.
 */
const revokeAgencyInvite = async (adminUserId, inviteId) => {
    const result = await db.query(
        `DELETE FROM agency_invites WHERE id = $2 AND agency_id = ${ADMINISTERED} AND accepted_at IS NULL;`,
        [adminUserId, inviteId]
    );
    return result.rowCount > 0;
};

/**
 * An invite by its token, with the company's name and who sent it, or null.
 * @param {string} token - Already format-checked.
 * @returns {Promise<{id: string, agency_id: string, agency_name: string, invited_by_name: string, invited_email: string, token: string, is_usable: boolean}|null>}
 */
const findAgencyInviteByToken = async (token) => {
    const result = await db.query(
        `SELECT ai.id, ai.agency_id, ai.invited_email, ai.token, ag.name AS agency_name,
                COALESCE(u.display_name, u.email) AS invited_by_name,
                (ai.accepted_at IS NULL AND ai.expires_at > NOW()) AS is_usable
           FROM agency_invites ai
           JOIN agencies ag ON ag.id = ai.agency_id
           JOIN users u ON u.id = ai.invited_by
          WHERE ai.token = $1;`,
        [token]
    );
    return result.rows[0] ?? null;
};

/**
 * A planner accepts an invite. In one transaction, with the company row locked so two
 * acceptances at once cannot pass the seat limit: the invite is used up and they join as a planner.
 * @param {string} token - Already format-checked.
 * @param {{id: string, email: string}} user - The signed-in planner (the controller checked the email).
 * @returns {Promise<'joined'|'unavailable'|'full'|'inAgency'>}
 */
const acceptAgencyInvite = async (token, user) => {
    try {
        return await withTransaction(async (client) => {
            const invite = (
                await client.query(
                    `SELECT ai.id, ai.agency_id FROM agency_invites ai
                      WHERE ai.token = $1 AND ai.accepted_at IS NULL AND ai.expires_at > NOW()
                        AND lower(ai.invited_email) = lower($2)
                      FOR UPDATE;`,
                    [token, user.email]
                )
            ).rows[0];
            if (!invite) return 'unavailable';
            await client.query(`SELECT id FROM agencies WHERE id = $1 FOR UPDATE;`, [invite.agency_id]);
            const inAgency = await client.query(`SELECT 1 FROM agency_members WHERE user_id = $1;`, [user.id]);
            if (inAgency.rowCount > 0) return 'inAgency';
            const seats = await client.query(`SELECT count(*)::int AS n FROM agency_members WHERE agency_id = $1;`, [
                invite.agency_id
            ]);
            if (seats.rows[0].n >= AGENCY_SEATS) return 'full';
            await client.query(`INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'planner');`, [
                invite.agency_id,
                user.id
            ]);
            await client.query(`UPDATE agency_invites SET accepted_at = NOW() WHERE id = $1;`, [invite.id]);
            return 'joined';
        });
    } catch (error) {
        // The same person joining two companies at the same moment: the second one loses.
        if (error.code === PG_ERRORS.UNIQUE_VIOLATION) return 'inAgency';
        throw error;
    }
};

/**
 * The administrator removes a planner from their company. The administrator cannot be removed.
 * Co-planner memberships that came through the company go too (DROP_SHARED).
 * @param {string} adminUserId
 * @param {string} memberUserId
 * @returns {Promise<boolean>} False for someone not a planner in their company.
 */
const removeAgencyMember = async (adminUserId, memberUserId) => {
    const result = await db.query(
        `WITH gone AS (
           DELETE FROM agency_members WHERE agency_id = ${ADMINISTERED} AND user_id = $2 AND role = 'planner'
           RETURNING agency_id, user_id
         ), ${DROP_SHARED}
         SELECT count(*)::int AS n FROM gone;`,
        [adminUserId, memberUserId]
    );
    return result.rows[0].n > 0;
};

/**
 * A planner leaves their company. The administrator cannot leave (they pay for it).
 * Co-planner memberships that came through the company go too (DROP_SHARED).
 * @param {string} userId
 * @returns {Promise<boolean>} False when they are in none or are its administrator.
 */
const leaveAgency = async (userId) => {
    const result = await db.query(
        `WITH gone AS (
           DELETE FROM agency_members WHERE user_id = $1 AND role = 'planner' RETURNING agency_id, user_id
         ), ${DROP_SHARED}
         SELECT count(*)::int AS n FROM gone;`,
        [userId]
    );
    return result.rows[0].n > 0;
};

/**
 * Colleagues from the person's company who could be added to one of their weddings as co-planners:
 * everyone else in the company who is not in that wedding yet. Empty when they are in no company.
 * @param {string} userId - The wedding's owner (the route checked the role).
 * @param {string} weddingId
 * @returns {Promise<Array<{user_id: string, display_name: string|null, email: string}>>}
 */
const findShareableColleagues = async (userId, weddingId) => {
    const result = await db.query(
        `SELECT u.id AS user_id, u.display_name, u.email
           FROM agency_members me
           JOIN agency_members c ON c.agency_id = me.agency_id AND c.user_id <> me.user_id
           JOIN users u ON u.id = c.user_id
          WHERE me.user_id = $1
            AND NOT EXISTS (SELECT 1 FROM wedding_members wm WHERE wm.wedding_id = $2 AND wm.user_id = c.user_id)
          ORDER BY lower(coalesce(u.display_name, u.email)), u.id;`,
        [userId, weddingId]
    );
    return result.rows;
};

/**
 * Adds a colleague to one of the person's weddings as a co-planner (editor), recording the company
 * it came through. The colleague must be in the same company, checked in the same statement that
 * adds them, so a forged id from anywhere else changes nothing. Someone already in the wedding
 * keeps their role.
 * @param {string} userId - The wedding's owner (the route checked the role).
 * @param {string} weddingId
 * @param {string} colleagueId
 * @returns {Promise<boolean>} True when the colleague was added.
 */
const shareWeddingWithColleague = async (userId, weddingId, colleagueId) => {
    const result = await db.query(
        `INSERT INTO wedding_members (wedding_id, user_id, role, agency_id)
         SELECT $2, c.user_id, 'editor', c.agency_id
           FROM agency_members me
           JOIN agency_members c ON c.agency_id = me.agency_id AND c.user_id <> me.user_id
          WHERE me.user_id = $1 AND c.user_id = $3
         ON CONFLICT (wedding_id, user_id) DO NOTHING;`,
        [userId, weddingId, colleagueId]
    );
    return result.rowCount > 0;
};

export {
    findAgencyForUser,
    findAgencyMembers,
    findAdministeredPlanners,
    findAgencyInvites,
    createAgency,
    renameAgency,
    createAgencyInvite,
    revokeAgencyInvite,
    findAgencyInviteByToken,
    acceptAgencyInvite,
    removeAgencyMember,
    leaveAgency,
    findShareableColleagues,
    shareWeddingWithColleague
};
