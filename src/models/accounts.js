import { ENDED_SUBSCRIPTION_STATUSES } from '../constants.js';
import { withTransaction } from './db.js';

/**
 * Deleting a person's own account (CLD-029), as the privacy policy describes it: the account and
 * the weddings only they belong to go, except what is kept for billing (a wedding holding invoices
 * stays, with no members, like deleteWedding keeps one). Everything account-owned goes with the
 * user row through its ON DELETE rules; in shared weddings only their membership goes.
 */

/**
 * Whether Stripe would keep charging: a subscription that has not ended and is not set to end.
 * @param {{subscription_id: string|null, subscription_status: string|null, cancel_at_period_end: boolean}} row
 * @returns {boolean}
 */
const subscriptionStillCharging = (row) =>
    Boolean(row.subscription_id) &&
    !ENDED_SUBSCRIPTION_STATUSES.includes(row.subscription_status) &&
    row.cancel_at_period_end !== true;

/**
 * Deletes an account, unless something would be left without its owner or keep being charged.
 * Locks the user and their weddings first, so a member who joins or an owner who leaves at the same
 * moment is seen; a wedding someone joins meanwhile is shared and is not deleted.
 * @param {string} userId
 * @returns {Promise<{outcome: 'deleted', weddingsDeleted: number, weddingsKept: number}
 *   | {outcome: 'missing'}
 *   | {outcome: 'subscription'}
 *   | {outcome: 'soleOwner', weddings: string[]}
 *   | {outcome: 'companyAdmin', company: string}>}
 *   soleOwner: weddings others belong to where they are the only owner (hand them over first);
 *   companyAdmin: a company with other planners in it (they would lose it).
 */
const deleteAccount = (userId) =>
    withTransaction(async (client) => {
        const user = await client.query(
            `SELECT subscription_id, subscription_status, cancel_at_period_end FROM users WHERE id = $1 FOR UPDATE;`,
            [userId]
        );
        if (!user.rows[0]) return { outcome: 'missing' };
        if (subscriptionStillCharging(user.rows[0])) return { outcome: 'subscription' };

        const weddings = await client.query(
            `SELECT w.id, w.name, m.role,
                    EXISTS (SELECT 1 FROM wedding_members o WHERE o.wedding_id = w.id AND o.user_id <> $1) AS shared,
                    EXISTS (SELECT 1 FROM wedding_members o
                             WHERE o.wedding_id = w.id AND o.user_id <> $1 AND o.role = 'owner') AS other_owner
               FROM wedding_members m
               JOIN weddings w ON w.id = m.wedding_id
              WHERE m.user_id = $1
              ORDER BY w.name, w.id
                FOR UPDATE OF w;`,
            [userId]
        );
        const stranded = weddings.rows.filter((w) => w.role === 'owner' && w.shared && !w.other_owner);
        if (stranded.length > 0) return { outcome: 'soleOwner', weddings: stranded.map((w) => w.name) };

        const company = await client.query(
            `SELECT a.name FROM agency_members am JOIN agencies a ON a.id = am.agency_id
              WHERE am.user_id = $1 AND am.role = 'admin'
                AND EXISTS (SELECT 1 FROM agency_members o WHERE o.agency_id = a.id AND o.user_id <> $1)
              LIMIT 1;`,
            [userId]
        );
        if (company.rows[0]) return { outcome: 'companyAdmin', company: company.rows[0].name };

        const solo = weddings.rows.filter((w) => !w.shared).map((w) => w.id);
        await client.query(`DELETE FROM users WHERE id = $1;`, [userId]);
        // Re-checked after the user row is gone: nobody else may have joined, and invoices are billing records.
        const deleted = await client.query(
            `DELETE FROM weddings w
              WHERE w.id = ANY($1::uuid[])
                AND NOT EXISTS (SELECT 1 FROM wedding_members m WHERE m.wedding_id = w.id)
                AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.wedding_id = w.id);`,
            [solo]
        );
        return { outcome: 'deleted', weddingsDeleted: deleted.rowCount, weddingsKept: solo.length - deleted.rowCount };
    });

export { deleteAccount, subscriptionStillCharging };
