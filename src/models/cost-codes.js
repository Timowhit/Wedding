import db from './db.js';
import { MAX_COST_CODES_PER_OWNER } from '../constants.js';

/**
 * Cost codes: named services with an hourly rate, picked when time is logged (REQ-095).
 * Personal codes are scoped by user_id. Company codes are scoped by the company the signed-in
 * person is in (to read and pick) or administers (to write): no function takes a company id
 * from a request.
 */

// The company the person ($1) is in, and the one they administer.
const MY_AGENCY = `(SELECT agency_id FROM agency_members WHERE user_id = $1)`;
const ADMINISTERED = `(SELECT agency_id FROM agency_members WHERE user_id = $1 AND role = 'admin')`;
/** Codes a person can log time with: their own and their company's. */
const PICKABLE = `(c.user_id = $1 OR c.agency_id = ${MY_AGENCY})`;

/**
 * The codes a person can pick: their company's (owner 'company') then their own (owner 'me'),
 * each by name.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, rate: number, owner: 'me'|'company'}>>}
 */
const findCostCodes = async (userId) => {
    const result = await db.query(
        `SELECT c.id, c.name, c.rate::float AS rate,
                CASE WHEN c.user_id IS NULL THEN 'company' ELSE 'me' END AS owner
           FROM cost_codes c
          WHERE ${PICKABLE}
          ORDER BY c.user_id IS NOT NULL, lower(c.name), c.id;`,
        [userId]
    );
    return result.rows;
};

/**
 * Adds a personal code, unless the person already has MAX_COST_CODES_PER_OWNER.
 * @param {string} userId
 * @param {{name: string, rate: number}} code - Already validated.
 * @returns {Promise<{id: string}|null>} Null when the limit is reached.
 * @throws {Error} 23505 (unique_violation) when they already have a code with this name.
 */
const createPersonalCostCode = async (userId, { name, rate }) => {
    const result = await db.query(
        `INSERT INTO cost_codes (user_id, name, rate)
         SELECT $1, $2, $3
         WHERE (SELECT COUNT(*) FROM cost_codes WHERE user_id = $1) < $4
         RETURNING id;`,
        [userId, name, rate, MAX_COST_CODES_PER_OWNER]
    );
    return result.rows[0] ?? null;
};

/**
 * Adds a code to the company the person administers, unless it has MAX_COST_CODES_PER_OWNER.
 * @param {string} adminUserId
 * @param {{name: string, rate: number}} code - Already validated.
 * @returns {Promise<{id: string}|null>} Null when they administer no company or the limit is reached.
 * @throws {Error} 23505 (unique_violation) when the company already has a code with this name.
 */
const createCompanyCostCode = async (adminUserId, { name, rate }) => {
    const result = await db.query(
        `INSERT INTO cost_codes (agency_id, name, rate)
         SELECT ag.agency_id, $2, $3 FROM ${ADMINISTERED} AS ag(agency_id)
         WHERE ag.agency_id IS NOT NULL
           AND (SELECT COUNT(*) FROM cost_codes WHERE agency_id = ag.agency_id) < $4
         RETURNING id;`,
        [adminUserId, name, rate, MAX_COST_CODES_PER_OWNER]
    );
    return result.rows[0] ?? null;
};

// Which codes a person may change: their own, or ($3 = 'company') those of the company they administer.
const WRITABLE = `CASE WHEN $3 = 'company' THEN agency_id = ${ADMINISTERED} ELSE user_id = $1 END`;

/**
 * Renames or re-prices one code. Time already logged keeps the name and rate it was logged at.
 * @param {string} userId
 * @param {'me'|'company'} owner - Personal, or the company the person administers.
 * @param {string} id
 * @param {{name: string, rate: number}} code - Already validated.
 * @returns {Promise<boolean>} False when no such code is theirs to change.
 * @throws {Error} 23505 (unique_violation) when another code of the same owner has this name.
 */
const updateCostCode = async (userId, owner, id, { name, rate }) => {
    const result = await db.query(
        `UPDATE cost_codes SET name = $4, rate = $5, updated_at = NOW() WHERE id = $2 AND ${WRITABLE};`,
        [userId, id, owner, name, rate]
    );
    return result.rowCount > 0;
};

/**
 * Deletes one code. Time already logged with it keeps its name and rate.
 * @param {string} userId
 * @param {'me'|'company'} owner - Personal, or the company the person administers.
 * @param {string} id
 * @returns {Promise<boolean>} False when no such code is theirs to delete.
 */
const deleteCostCode = async (userId, owner, id) => {
    const result = await db.query(`DELETE FROM cost_codes WHERE id = $2 AND ${WRITABLE};`, [userId, id, owner]);
    return result.rowCount > 0;
};

export { PICKABLE, findCostCodes, createPersonalCostCode, createCompanyCostCode, updateCostCode, deleteCostCode };
