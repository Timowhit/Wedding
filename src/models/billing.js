import { ENDED_SUBSCRIPTION_STATUSES, WRITABLE_SUBSCRIPTION_STATUSES } from '../constants.js';
import db from './db.js';

/**
 * @param {string} id - A Stripe event id.
 * @returns {Promise<boolean>} True when the event was already applied.
 */
const stripeEventSeen = async (id) => {
    const result = await db.query('SELECT 1 FROM stripe_events WHERE id = $1;', [id]);
    return result.rowCount > 0;
};

/**
 * Records a Stripe webhook event the first time it arrives. Stripe retries deliveries, so the
 * same event can come more than once; only the first is applied.
 * @param {string} id - The event id (evt_...).
 * @param {string} type
 * @returns {Promise<boolean>} True when the event is new.
 */
const recordStripeEvent = async (id, type) => {
    const result = await db.query(`INSERT INTO stripe_events (id, type) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING;`, [
        id,
        type
    ]);
    return result.rowCount === 1;
};

/**
 * Saves a planner's subscription as Stripe reported it. The planner is found by the user id
 * the app put in the subscription's metadata, or else by their Stripe customer. A report older
 * than the last one applied (events can arrive out of order) changes nothing, and neither does
 * one about another subscription while the saved one is still in use (unless the new one is live).
 * @param {{userId: string|null, customerId: string|null, subscriptionId: string, status: string, plan: string|null, interval: string|null, currentPeriodEnd: Date|null, cancelAtPeriodEnd: boolean}} values
 *        userId must already be a valid UUID or null.
 * @param {Date} reportedAt - When Stripe made the report (event.created), or now for a read.
 * @returns {Promise<{userId: string, previousStatus: string|null}|null>} The planner updated, with
 *          the status they had before (so a change such as a first failed payment can be told
 *          apart from a repeat), or null when nothing was saved.
 * @throws {Error} With code 23505 if the customer already belongs to another account.
 */
const saveSubscription = async (values, reportedAt) => {
    if (!values.userId && !values.customerId) return null;
    const result = await db.query(
        `UPDATE users
         SET stripe_customer_id = COALESCE($2, users.stripe_customer_id),
             subscription_id = $3, subscription_status = $4, plan = $5, billing_interval = $6,
             current_period_end = $7, cancel_at_period_end = $8, billing_synced_at = $9
         -- The FROM row is read before this update, so it still holds the previous status.
         FROM users previous
         WHERE previous.id = users.id AND users.account_type = 'planner'
           AND (users.id = $1 OR ($1::uuid IS NULL AND users.stripe_customer_id = $2))
           AND (users.billing_synced_at IS NULL OR users.billing_synced_at <= $9)
           -- An older subscription (replaced or ended) never overwrites the one in use.
           AND (users.subscription_id IS NULL OR users.subscription_id = $3
                OR users.subscription_status = ANY($10::text[]) OR $4 = ANY($11::text[]))
         RETURNING users.id AS user_id, previous.subscription_status AS previous_status;`,
        [
            values.userId,
            values.customerId,
            values.subscriptionId,
            values.status,
            values.plan,
            values.interval,
            values.currentPeriodEnd,
            values.cancelAtPeriodEnd,
            reportedAt,
            ENDED_SUBSCRIPTION_STATUSES,
            WRITABLE_SUBSCRIPTION_STATUSES
        ]
    );
    const row = result.rows[0];
    return row ? { userId: row.user_id, previousStatus: row.previous_status } : null;
};

/**
 * True when the planner's saved subscription came from a report made in the same second as this
 * one. Stripe's event times are whole seconds, so two such events cannot be put in order by time
 * (CLD-021); the caller then reads the subscription back from Stripe instead.
 * @param {{userId: string|null, customerId: string|null}} values - Found the way saveSubscription finds them.
 * @param {Date} reportedAt
 * @returns {Promise<boolean>}
 */
const isSameSecondReport = async (values, reportedAt) => {
    if (!values.userId && !values.customerId) return false;
    const result = await db.query(
        `SELECT 1 FROM users
         WHERE account_type = 'planner' AND billing_synced_at = $3
           AND (id = $1 OR ($1::uuid IS NULL AND stripe_customer_id = $2));`,
        [values.userId, values.customerId, reportedAt]
    );
    return result.rowCount > 0;
};

export { stripeEventSeen, recordStripeEvent, saveSubscription, isSameSecondReport };
