import { withLocalTimes } from './activity.js';
import db from './db.js';
import { appTimeZone } from '../utils/today.js';

/**
 * Whether a figure really changed. Amounts are compared in whole cents, since a stored '30.00' and
 * a typed 30 are the same money.
 */
const differs = (field, before, after) => {
    if (before === null || after === null) return before !== after;
    return field === 'amount' ? Math.round(before * 100) !== Math.round(after * 100) : before !== after;
};

/**
 * Records changed money figures (REQ-115): one row each, skipping figures that stayed the same.
 * Always inside the transaction that makes the change, so the history never disagrees with it.
 * @param {import('pg').PoolClient} client - The transaction's client.
 * @param {string} weddingId
 * @param {{userId: string, name: string}} actor - Who made the change (actorOf).
 * @param {Array<{subject: 'budget_limit'|'category_plan'|'expense'|'contract'|'payment', name?: string|null, vendorId?: string|null, vendorName?: string|null, field?: 'amount'|'due_date'|'paid_on', before: number|string|null, after: number|string|null}>} changes
 *   null means there was, or is now, none. Dates as YYYY-MM-DD. A category plan's name is the category's stored value.
 * @returns {Promise<void>}
 */
const recordMoneyChanges = async (client, weddingId, actor, changes) => {
    for (const change of changes) {
        const { subject, name = null, vendorId = null, vendorName = null, field = 'amount', before, after } = change;
        if (!differs(field, before, after)) continue;
        const amounts = field === 'amount' ? [before, after] : [null, null];
        const dates = field === 'amount' ? [null, null] : [before, after];
        await client.query(
            `INSERT INTO money_changes (wedding_id, user_id, actor_name, vendor_id, vendor_name, subject, name,
                                        field, old_amount, new_amount, old_date, new_date)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12);`,
            [weddingId, actor.userId, actor.name, vendorId, vendorName, subject, name, field, ...amounts, ...dates]
        );
    }
};

/**
 * A page of a wedding's money history, newest first, with each day and time in `timeZone`.
 * Pages like the activity log, on (created_at, id).
 * @param {string} weddingId
 * @param {{vendorId?: string|null, before?: {at: string, id: string|null}|null, limit: number, timeZone?: string}} options -
 *   vendorId: only that vendor's contract and payments. before: the previous page's cursor (readActivityCursor).
 * @returns {Promise<{changes: Array<{actor_name: string, vendor_id: string|null, vendor_name: string|null, subject: string, name: string|null, field: string, old_amount: number|null, new_amount: number|null, old_date: string|null, new_date: string|null, day: string, time: string}>, nextBefore: string|null}>}
 */
const findMoneyChanges = async (weddingId, { vendorId = null, before = null, limit, timeZone = appTimeZone() }) => {
    const result = await db.query(
        `SELECT id, actor_name, vendor_id, vendor_name, subject, name, field,
                old_amount::float AS old_amount, new_amount::float AS new_amount,
                old_date::text AS old_date, new_date::text AS new_date,
                created_at, to_json(created_at) #>> '{}' AS at
         FROM money_changes
         WHERE wedding_id = $1
           AND ($2::uuid IS NULL OR vendor_id = $2)
           AND ($3::timestamptz IS NULL
                OR ($4::uuid IS NULL AND created_at < $3)
                OR ($4::uuid IS NOT NULL AND (created_at, id) < ($3::timestamptz, $4::uuid)))
         ORDER BY created_at DESC, id DESC
         LIMIT $5;`,
        [weddingId, vendorId, before?.at ?? null, before?.id ?? null, limit + 1]
    );
    const changes = withLocalTimes(result.rows.slice(0, limit), timeZone);
    const last = changes.at(-1);
    return { changes, nextBefore: result.rows.length > limit ? `${last.at}~${last.id}` : null };
};

export { recordMoneyChanges, findMoneyChanges };
