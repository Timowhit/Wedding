import { MAX_PACKAGES_PER_USER } from '../constants.js';
import db from './db.js';

/**
 * A planner's service packages (scoped by user_id, like the rest of their library).
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, description: string|null, price: string}>>}
 */
const findPackages = async (userId) => {
    const result = await db.query(
        `SELECT id, name, description, price FROM service_packages WHERE user_id = $1 ORDER BY LOWER(name), id;`,
        [userId]
    );
    return result.rows;
};

/**
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<{id: string, name: string, description: string|null, price: string}|null>}
 */
const findPackage = async (id, userId) => {
    const result = await db.query(
        `SELECT id, name, description, price FROM service_packages WHERE id = $1 AND user_id = $2;`,
        [id, userId]
    );
    return result.rows[0] ?? null;
};

/**
 * Adds a package, unless the planner already has MAX_PACKAGES_PER_USER.
 * @param {string} userId
 * @param {{name: string, description: string|null, price: number}} pkg - Already validated.
 * @returns {Promise<{id: string}|null>} Null when the limit is reached.
 * @throws {Error} With code 23505 when the planner already has a package with this name.
 */
const createPackage = async (userId, { name, description, price }) => {
    const result = await db.query(
        `INSERT INTO service_packages (user_id, name, description, price)
         SELECT $1, $2, $3, $4
         WHERE (SELECT COUNT(*) FROM service_packages WHERE user_id = $1) < $5
         RETURNING id;`,
        [userId, name, description, price, MAX_PACKAGES_PER_USER]
    );
    return result.rows[0] ?? null;
};

/**
 * @param {string} id
 * @param {string} userId
 * @param {{name: string, description: string|null, price: number}} pkg - Already validated.
 * @returns {Promise<boolean>}
 * @throws {Error} With code 23505 when another of the planner's packages has this name.
 */
const updatePackage = async (id, userId, { name, description, price }) => {
    const result = await db.query(
        `UPDATE service_packages SET name = $3, description = $4, price = $5, updated_at = NOW()
         WHERE id = $1 AND user_id = $2;`,
        [id, userId, name, description, price]
    );
    return result.rowCount > 0;
};

/**
 * Deleting a package changes no invoice: an invoice keeps its own copy of the line.
 * @param {string} id
 * @param {string} userId
 * @returns {Promise<boolean>}
 */
const deletePackage = async (id, userId) => {
    const result = await db.query(`DELETE FROM service_packages WHERE id = $1 AND user_id = $2;`, [id, userId]);
    return result.rowCount > 0;
};

export { findPackages, findPackage, createPackage, updatePackage, deletePackage };
