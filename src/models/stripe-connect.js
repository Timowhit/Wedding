import db from './db.js';

/**
 * A planner's connected Stripe account (CLD-033), on their own users row. Scoped by user id.
 */

/**
 * @param {string} userId
 * @returns {Promise<{accountId: string|null, chargesEnabled: boolean}>}
 */
const findConnectedAccount = async (userId) => {
    const result = await db.query(`SELECT stripe_account_id, stripe_charges_enabled FROM users WHERE id = $1;`, [
        userId
    ]);
    const row = result.rows[0];
    return { accountId: row?.stripe_account_id ?? null, chargesEnabled: Boolean(row?.stripe_charges_enabled) };
};

/**
 * Keeps the account Stripe just created, unless the planner already has one (a second click in
 * another tab): then the one kept first wins and is returned.
 * @param {string} userId
 * @param {string} accountId
 * @returns {Promise<string>} The planner's account id.
 */
const saveConnectedAccount = async (userId, accountId) => {
    const result = await db.query(
        `UPDATE users SET stripe_account_id = COALESCE(stripe_account_id, $2) WHERE id = $1
         RETURNING stripe_account_id;`,
        [userId, accountId]
    );
    return result.rows[0].stripe_account_id;
};

/**
 * Records whether the planner's account can take payments, as Stripe reported it. Only for the
 * account the planner has, so a stale report about another account changes nothing.
 * @param {string} userId
 * @param {string} accountId
 * @param {boolean} chargesEnabled
 * @returns {Promise<boolean>} False when that is not the planner's account.
 */
const setChargesEnabled = async (userId, accountId, chargesEnabled) => {
    const result = await db.query(
        `UPDATE users SET stripe_charges_enabled = $3 WHERE id = $1 AND stripe_account_id = $2;`,
        [userId, accountId, chargesEnabled]
    );
    return result.rowCount > 0;
};

export { findConnectedAccount, saveConnectedAccount, setChargesEnabled };
