import { MAX_TAX_RATES_PER_USER } from '../constants.js';
import db from './db.js';

/**
 * A planner's named tax rates (CLD-035), scoped by user_id like the rest of their library. An
 * invoice line copies the name and rate when it is added, so nothing here changes an invoice.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, rate: string}>>}
 */
const findTaxRates = async (userId) => {
    const result = await db.query(`SELECT id, name, rate FROM tax_rates WHERE user_id = $1 ORDER BY LOWER(name), id;`, [
        userId
    ]);
    return result.rows;
};

/**
 * One of the planner's tax rates, or null when it is not theirs.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<{id: string, name: string, rate: string}|null>}
 */
const findTaxRate = async (id, userId) => {
    const result = await db.query(`SELECT id, name, rate FROM tax_rates WHERE id = $1 AND user_id = $2;`, [id, userId]);
    return result.rows[0] ?? null;
};

/**
 * Adds a tax rate, unless the planner already has MAX_TAX_RATES_PER_USER.
 * @param {string} userId
 * @param {{name: string, rate: number}} taxRate - Already validated.
 * @returns {Promise<{id: string}|null>} Null when the limit is reached.
 * @throws {Error} With code 23505 when the planner already has a rate with this name.
 */
const createTaxRate = async (userId, { name, rate }) => {
    const result = await db.query(
        `INSERT INTO tax_rates (user_id, name, rate)
         SELECT $1, $2, $3
         WHERE (SELECT COUNT(*) FROM tax_rates WHERE user_id = $1) < $4
         RETURNING id;`,
        [userId, name, rate, MAX_TAX_RATES_PER_USER]
    );
    return result.rows[0] ?? null;
};

/**
 * Deleting a rate changes no invoice: each line keeps the name and rate it was charged.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
const deleteTaxRate = async (id, userId) => {
    const result = await db.query(`DELETE FROM tax_rates WHERE id = $1 AND user_id = $2;`, [id, userId]);
    return result.rowCount > 0;
};

export { findTaxRates, findTaxRate, createTaxRate, deleteTaxRate };
