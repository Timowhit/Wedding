import db, { withTransaction } from './db.js';
import { COUNTED_STATUS, PAID_ONLY_STATUS, PAYMENT_DUE_WINDOW_DAYS, VENDOR_BUDGET_CATEGORY } from '../constants.js';
import { todayIso } from '../utils/today.js';
import { recordMoneyChanges } from './money-changes.js';
import { lockVendorContract } from './vendors.js';
import { findMemberZoneDays, weddingDaySql } from './weddings.js';

/*
 * Every money figure for vendors is worked out here, so the vendor page, the budget, the
 * dashboards and the planner cards can never disagree. The rules (see the payments design):
 *   Booked    counts in full:   committed = max(contract total, sum of payments)
 *   Declined  counts paid only: committed = paid = sum of paid payments (that money is gone)
 *   others    count nothing;    a contract total is only a quote
 * Each vendor is worked out on its own and then summed, so overpaying one vendor never hides
 * money owed to another.
 */

const PAYMENT_COLUMNS = 'id, vendor_id, label, amount::float AS amount, due_date, paid_on, note, file_id';

/**
 * Per-vendor figures. `scope` picks the weddings ('= $1' for one id, '= ANY($1)' for an array);
 * $2 today, $3 counted status, $4 paid-only status. With `exact`, amounts stay NUMERIC so callers
 * can add them up without float rounding.
 */
const vendorMoneySql = (scope, { exact = false } = {}) => {
    const cast = exact ? '' : '::float';
    return `
    WITH pay AS (
        SELECT vendor_id,
               SUM(amount) AS scheduled,
               COALESCE(SUM(amount) FILTER (WHERE paid_on IS NOT NULL), 0) AS paid,
               BOOL_OR(paid_on IS NULL AND due_date < $2::date) AS overdue,
               MIN(due_date) FILTER (WHERE paid_on IS NULL) AS next_due
        FROM vendor_payments WHERE wedding_id ${scope} GROUP BY vendor_id
    ), figures AS (
        SELECT v.id, v.wedding_id, v.name, v.category, v.status, v.contract_total,
               COALESCE(p.scheduled, 0) AS scheduled,
               COALESCE(p.overdue, FALSE) AS overdue, p.next_due,
               CASE WHEN v.status = $3 THEN GREATEST(COALESCE(v.contract_total, 0), COALESCE(p.scheduled, 0))
                    WHEN v.status = $4 THEN COALESCE(p.paid, 0)
                    ELSE 0 END AS committed,
               CASE WHEN v.status IN ($3, $4) THEN COALESCE(p.paid, 0) ELSE 0 END AS paid
        FROM vendors v LEFT JOIN pay p ON p.vendor_id = v.id
        WHERE v.wedding_id ${scope}
    )
    SELECT id, wedding_id, name, category, status,
           contract_total${cast} AS contract_total, scheduled${cast} AS scheduled,
           committed${cast} AS committed, paid${cast} AS paid,
           GREATEST(committed - paid, 0)${cast} AS owed,
           overdue, next_due
    FROM figures`;
};

const vendorMoneyRows = async (weddingId, today) =>
    (await db.query(vendorMoneySql('= $1'), [weddingId, today, COUNTED_STATUS, PAID_ONLY_STATUS])).rows;

/**
 * Money figures for every vendor of a wedding.
 * @param {string} weddingId
 * @param {string} [today] - YYYY-MM-DD; defaults to todayIso().
 * @returns {Promise<Map<string, {counts: boolean, quote: number|null, committed: number, paid: number, owed: number, scheduled: number, unscheduled: number|null, overdue: boolean, nextDue: Date|null}>>}
 *   `counts` is true for a booked vendor. `unscheduled` is the contract total minus all scheduled payments
 *   (negative when more is scheduled than the total; null without a total).
 */
const findVendorMoney = async (weddingId, today = todayIso()) => {
    const rows = await vendorMoneyRows(weddingId, today);
    return new Map(
        rows.map((row) => {
            const counts = row.status === COUNTED_STATUS;
            const quote = counts || row.status === PAID_ONLY_STATUS ? null : row.contract_total;
            return [
                row.id,
                {
                    counts,
                    quote,
                    committed: row.committed,
                    paid: row.paid,
                    owed: row.owed,
                    scheduled: row.scheduled,
                    unscheduled: row.contract_total === null ? null : row.contract_total - row.scheduled,
                    overdue: counts && row.overdue,
                    nextDue: counts ? row.next_due : null
                }
            ];
        })
    );
};

/**
 * Budget totals for a wedding. Ordinary expenses count as already paid.
 * @param {string} weddingId
 * @returns {Promise<{limit: number, committed: number, paid: number, owed: number, expenses: number, remaining: number, over: boolean}>}
 */
const findMoneySummary = async (weddingId) => {
    // Totals, differences and the over-budget test stay NUMERIC in SQL: adding floats in JS can
    // make 1000.01 + 500.10 exceed a 1500.11 budget by a fraction of a cent.
    const result = await db.query(
        `WITH v AS (${vendorMoneySql('= $1', { exact: true })}),
              totals AS (
                  SELECT (SELECT COALESCE(MAX(total), 0) FROM budget_limits WHERE wedding_id = $1) AS limit_total,
                         (SELECT COALESCE(SUM(amount), 0) FROM budget_items WHERE wedding_id = $1) AS expenses,
                         (SELECT COALESCE(SUM(committed), 0) FROM v) AS vendor_committed,
                         (SELECT COALESCE(SUM(paid), 0) FROM v) AS vendor_paid,
                         (SELECT COALESCE(SUM(owed), 0) FROM v) AS owed)
         SELECT limit_total::float AS limit_total, expenses::float AS expenses,
                (vendor_committed + expenses)::float AS committed,
                (vendor_paid + expenses)::float AS paid,
                owed::float AS owed,
                (limit_total - vendor_committed - expenses)::float AS remaining,
                (limit_total > 0 AND vendor_committed + expenses > limit_total) AS over
         FROM totals;`,
        [weddingId, todayIso(), COUNTED_STATUS, PAID_ONLY_STATUS]
    );
    const row = result.rows[0];
    return {
        limit: row.limit_total,
        committed: row.committed,
        paid: row.paid,
        owed: row.owed,
        expenses: row.expenses,
        remaining: row.remaining,
        over: row.over
    };
};

/**
 * Committed totals (counting vendors plus ordinary expenses) for several weddings at once, for
 * the planner's wedding cards.
 * @param {string[]} weddingIds
 * @returns {Promise<Map<string, number>>} Weddings with nothing committed are absent.
 */
const findCommittedByWedding = async (weddingIds) => {
    if (weddingIds.length === 0) return new Map();
    const result = await db.query(
        `WITH v AS (${vendorMoneySql('= ANY($1)', { exact: true })}),
              amounts AS (
                  SELECT wedding_id, committed FROM v
                  UNION ALL
                  SELECT wedding_id, amount FROM budget_items WHERE wedding_id = ANY($1))
         SELECT wedding_id, SUM(committed)::float AS committed FROM amounts GROUP BY wedding_id;`,
        [weddingIds, todayIso(), COUNTED_STATUS, PAID_ONLY_STATUS]
    );
    return new Map(result.rows.map((row) => [row.wedding_id, row.committed]));
};

/**
 * Vendors whose money counts in the budget (booked, or declined with paid payments).
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, name: string, category: string, budgetCategory: string, committed: number, paid: number, owed: number}>>}
 */
const findContractRows = async (weddingId) => {
    const rows = await vendorMoneyRows(weddingId, todayIso());
    return rows
        .filter((row) => row.committed > 0)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map(({ id, name, category, committed, paid, owed }) => ({
            id,
            name,
            category,
            budgetCategory: VENDOR_BUDGET_CATEGORY[category] ?? 'Other',
            committed,
            paid,
            owed
        }));
};

/**
 * Budget totals per category: ordinary expenses plus counting vendors' committed amounts under
 * their mapped budget category. Largest first.
 * @param {string} weddingId
 * @returns {Promise<Array<{category: string, total: number}>>}
 */
const findBudgetCategoryTotals = async (weddingId) => {
    const [expenses, contracts] = await Promise.all([
        db.query(
            'SELECT category, SUM(amount)::float AS total FROM budget_items WHERE wedding_id = $1 GROUP BY category;',
            [weddingId]
        ),
        findContractRows(weddingId)
    ]);
    const totals = new Map(expenses.rows.map((row) => [row.category, row.total]));
    const CENTS = 100;
    for (const row of contracts) {
        const sum = (totals.get(row.budgetCategory) ?? 0) + row.committed;
        totals.set(row.budgetCategory, Math.round(sum * CENTS) / CENTS);
    }
    return [...totals]
        .map(([category, total]) => ({ category, total }))
        .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
};

/**
 * True when an ordinary expense looks like it duplicates a booked vendor's contract: its name
 * contains the vendor's name, or it is in the vendor's (mapped) budget category with the same
 * amount as the contract total or one of its payments. Only used to show a warning.
 * @param {string} weddingId
 * @returns {Promise<boolean>}
 */
const findDuplicateExpenseHints = async (weddingId) => {
    const categoryPairs = Object.entries(VENDOR_BUDGET_CATEGORY);
    const result = await db.query(
        `WITH mapping (vendor_category, budget_category) AS (SELECT * FROM UNNEST($3::text[], $4::text[])),
              counted AS (
                  SELECT v.id, v.name, v.contract_total, m.budget_category
                  FROM vendors v JOIN mapping m ON m.vendor_category = v.category
                  WHERE v.wedding_id = $1 AND v.status = $2)
         SELECT EXISTS (
             SELECT 1 FROM budget_items b JOIN counted c ON TRUE
             WHERE b.wedding_id = $1
               AND (POSITION(LOWER(c.name) IN LOWER(b.name)) > 0
                    OR (b.category = c.budget_category
                        AND (b.amount = c.contract_total
                             OR b.amount IN (SELECT amount FROM vendor_payments p
                                             WHERE p.vendor_id = c.id AND p.wedding_id = $1))))
         ) AS found;`,
        [weddingId, COUNTED_STATUS, categoryPairs.map(([vendor]) => vendor), categoryPairs.map(([, budget]) => budget)]
    );
    return result.rows[0].found;
};

/** Unpaid, dated payments of booked vendors, with their wedding. $1 counted status, $2 today. */
// `day` is the SQL for "today": the app's ($2) for one wedding's lists, where the caller passes
// that wedding's day, or each wedding's own day across weddings (CLD-098).
const dueSelect = (day = '$2::date') => `
    SELECT p.id, p.wedding_id, w.name AS wedding_name, p.vendor_id, v.name AS vendor_name,
           p.label, p.amount::float AS amount, p.due_date, p.due_date < ${day} AS overdue
    FROM vendor_payments p
    JOIN vendors v ON v.id = p.vendor_id AND v.wedding_id = p.wedding_id
    JOIN weddings w ON w.id = p.wedding_id
    WHERE p.paid_on IS NULL AND p.due_date IS NOT NULL AND v.status = $1`;

/**
 * Timing and planning figures for the budget page, next to findMoneySummary: unpaid payments of
 * booked vendors that are overdue or due within `days` (the same payments the "Payments due" lists
 * show, so the totals and the lists agree), and how much of the budget is planned in categories.
 * Sums stay NUMERIC in SQL, like findMoneySummary.
 * @param {string} weddingId
 * @param {{today?: string, days?: number}} [options] - today: YYYY-MM-DD (todayIso()); days: the window.
 * @returns {Promise<{overdue: number, overdueCount: number, dueSoon: number, dueSoonCount: number, allocated: number, unallocated: number|null}>}
 *   unallocated is the budget limit minus the planned amounts (negative when more is planned than
 *   the budget), or null without a limit.
 */
const findBudgetOverview = async (weddingId, { today = todayIso(), days = PAYMENT_DUE_WINDOW_DAYS } = {}) => {
    const result = await db.query(
        `WITH due AS (
                  -- The rows dueSelect lists, with the amount kept NUMERIC so the sums are exact.
                  SELECT p.amount, p.due_date
                  FROM vendor_payments p JOIN vendors v ON v.id = p.vendor_id AND v.wedding_id = p.wedding_id
                  WHERE p.paid_on IS NULL AND p.due_date IS NOT NULL AND v.status = $1 AND p.wedding_id = $3),
              figures AS (
                  SELECT COALESCE(SUM(amount) FILTER (WHERE due_date < $2::date), 0) AS overdue,
                         COUNT(*) FILTER (WHERE due_date < $2::date) AS overdue_count,
                         COALESCE(SUM(amount) FILTER (WHERE due_date >= $2::date AND due_date <= $2::date + $4::int), 0)
                             AS due_soon,
                         COUNT(*) FILTER (WHERE due_date >= $2::date AND due_date <= $2::date + $4::int) AS due_soon_count
                  FROM due),
              plan AS (
                  SELECT (SELECT COALESCE(SUM(planned), 0) FROM budget_categories WHERE wedding_id = $3) AS allocated,
                         (SELECT COALESCE(MAX(total), 0) FROM budget_limits WHERE wedding_id = $3) AS limit_total)
         SELECT f.overdue::float AS overdue, f.overdue_count::int AS overdue_count,
                f.due_soon::float AS due_soon, f.due_soon_count::int AS due_soon_count,
                p.allocated::float AS allocated,
                CASE WHEN p.limit_total > 0 THEN (p.limit_total - p.allocated)::float END AS unallocated
         FROM figures f, plan p;`,
        [COUNTED_STATUS, today, weddingId, days]
    );
    const row = result.rows[0];
    return {
        overdue: row.overdue,
        overdueCount: row.overdue_count,
        dueSoon: row.due_soon,
        dueSoonCount: row.due_soon_count,
        allocated: row.allocated,
        unallocated: row.unallocated
    };
};

/**
 * "Payments due" for one wedding: overdue ones, then those due within `days`, soonest first.
 * @param {string} weddingId
 * @param {{today?: string, days?: number}} [options]
 * @returns {Promise<Array<{id: string, wedding_id: string, wedding_name: string, vendor_id: string, vendor_name: string, label: string|null, amount: number, due_date: Date, overdue: boolean}>>}
 */
const findPaymentsDue = async (weddingId, { today = todayIso(), days = PAYMENT_DUE_WINDOW_DAYS } = {}) => {
    const result = await db.query(
        `${dueSelect()} AND p.wedding_id = $3 AND p.due_date <= $2::date + $4::int
         ORDER BY p.due_date ASC, v.name ASC, p.id ASC;`,
        [COUNTED_STATUS, today, weddingId, days]
    );
    return result.rows;
};

// Across weddings each payment is overdue by the day where its wedding is; zones are $4 and $5.
const PLANNER_DAY = weddingDaySql('p.wedding_id', '$4', '$5', '$2');

/**
 * Latest due date (exclusive or inclusive) per planner filter; overdue payments are always
 * included. The month and the 30 days are counted from the app's day.
 */
const PLANNER_DUE_LIMITS = Object.freeze({
    month: `p.due_date < (date_trunc('month', $2::date) + INTERVAL '1 month')::date`,
    next30: `p.due_date <= $2::date + ${PAYMENT_DUE_WINDOW_DAYS}`,
    overdue: `p.due_date < ${PLANNER_DAY}`
});

/**
 * "Payments due" across every wedding a planner belongs to, past weddings included (an unpaid
 * bill is still owed) but archived ones left out.
 * @param {string} userId
 * @param {{filter?: 'month'|'next30'|'overdue', today?: string}} [options] - filter already validated.
 * @returns {Promise<Array<{id: string, wedding_id: string, wedding_name: string, vendor_id: string, vendor_name: string, label: string|null, amount: number, due_date: Date, overdue: boolean}>>}
 */
const findPlannerPaymentsDue = async (userId, { filter = 'month', today = todayIso() } = {}) => {
    const limit = PLANNER_DUE_LIMITS[filter] ?? PLANNER_DUE_LIMITS.month;
    const { zones, days } = await findMemberZoneDays(userId, today);
    const result = await db.query(
        `${dueSelect(PLANNER_DAY)} AND ${limit}
           AND p.wedding_id IN (SELECT wedding_id FROM wedding_members WHERE user_id = $3 AND role <> 'vendor')
           AND w.archived_at IS NULL
         ORDER BY p.due_date ASC, w.name ASC, v.name ASC, p.id ASC;`,
        [COUNTED_STATUS, today, userId, zones, days]
    );
    return result.rows;
};

/**
 * Number of overdue payments across a planner's weddings.
 * @param {string} userId
 * @param {string} [today]
 * @returns {Promise<number>}
 */
const countPlannerOverdue = async (userId, today = todayIso()) => {
    const { zones, days } = await findMemberZoneDays(userId, today);
    const result = await db.query(
        `SELECT COUNT(*)::int AS count FROM (${dueSelect(PLANNER_DAY)} AND ${PLANNER_DUE_LIMITS.overdue}
           AND p.wedding_id IN (SELECT wedding_id FROM wedding_members WHERE user_id = $3 AND role <> 'vendor')
           AND w.archived_at IS NULL) due;`,
        [COUNTED_STATUS, today, userId, zones, days]
    );
    return result.rows[0].count;
};

/**
 * A vendor's payments, by due date (undated last).
 * @param {string} vendorId
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, vendor_id: string, label: string|null, amount: number, due_date: Date|null, paid_on: Date|null, note: string|null, file_id: string|null, file_name: string|null}>>}
 */
const findPayments = async (vendorId, weddingId) => {
    const result = await db.query(
        // The file join is scoped to the same wedding and vendor, so it never shows someone else's file.
        `SELECT p.id, p.vendor_id, p.label, p.amount::float AS amount, p.due_date, p.paid_on, p.note,
                f.id AS file_id, f.name AS file_name
         FROM vendor_payments p
         LEFT JOIN wedding_files f ON f.id = p.file_id AND f.wedding_id = p.wedding_id AND f.vendor_id = p.vendor_id
         WHERE p.vendor_id = $1 AND p.wedding_id = $2
         ORDER BY p.due_date ASC NULLS LAST, p.created_at ASC, p.id ASC;`,
        [vendorId, weddingId]
    );
    return result.rows;
};

/**
 * Every vendor payment of a wedding with its vendor, for the payments download (REQ-117), by due
 * date (undated last). Includes vendors that are not booked; their status says so.
 * @param {string} weddingId
 * @returns {Promise<Array<{vendor: string, category: string|null, status: string, label: string|null, amount: string, due_date: string|null, paid_on: string|null, note: string|null}>>}
 *   Amounts as exact decimal text, dates as YYYY-MM-DD.
 */
const findWeddingPayments = async (weddingId) => {
    const result = await db.query(
        `SELECT v.name AS vendor, v.category, v.status, p.label, p.amount::text AS amount,
                p.due_date::text AS due_date, p.paid_on::text AS paid_on, p.note
         FROM vendor_payments p JOIN vendors v ON v.id = p.vendor_id AND v.wedding_id = p.wedding_id
         WHERE p.wedding_id = $1
         ORDER BY p.due_date ASC NULLS LAST, v.name ASC, p.created_at ASC, p.id ASC;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<{id: string, vendor_id: string, label: string|null, amount: number, due_date: Date|null, paid_on: Date|null, note: string|null, file_id: string|null}|null>}
 */
const findPayment = async (id, weddingId) => {
    const result = await db.query(`SELECT ${PAYMENT_COLUMNS} FROM vendor_payments WHERE id = $1 AND wedding_id = $2;`, [
        id,
        weddingId
    ]);
    return result.rows[0] ?? null;
};

/** A payment as the money history compares it, locked until the transaction ends. */
const lockPayment = async (client, id, weddingId) => {
    const result = await client.query(
        `SELECT p.vendor_id, v.name AS vendor_name, p.amount, p.due_date::text AS due_date, p.paid_on::text AS paid_on
         FROM vendor_payments p JOIN vendors v ON v.id = p.vendor_id
         WHERE p.id = $1 AND p.wedding_id = $2 FOR UPDATE OF p;`,
        [id, weddingId]
    );
    return result.rows[0] ?? null;
};

/** Records what a payment's figures became next to what lockPayment read. */
const recordPaymentChange = (client, weddingId, actor, previous, label, after) => {
    const payment = { subject: 'payment', name: label, vendorId: previous.vendor_id, vendorName: previous.vendor_name };
    return recordMoneyChanges(client, weddingId, actor, [
        { ...payment, before: previous.amount, after: after.amount },
        { ...payment, field: 'due_date', before: previous.due_date, after: after.dueDate },
        { ...payment, field: 'paid_on', before: previous.paid_on, after: after.paidOn }
    ]);
};

/**
 * Adds a payment to a vendor, only if that vendor belongs to the wedding (checked in the same
 * statement, so a forged vendor id adds nothing).
 * @param {string} vendorId
 * @param {string} weddingId
 * @param {{label: string|null, amount: number, dueDate: string|null, paidOn: string|null, note: string|null, fileId: string|null}} data - Already validated.
 * @param {{userId: string, name: string}} actor - Who is making the change, for the money history.
 * @returns {Promise<{id: string, vendor_id: string}|null>} Null when the vendor is not in this wedding.
 */
const createPayment = (vendorId, weddingId, { label, amount, dueDate, paidOn, note, fileId }, actor) =>
    withTransaction(async (client) => {
        const result = await client.query(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, label, amount, due_date, paid_on, note, file_id)
             SELECT wedding_id, id, $3, $4, $5, $6, $7,
                    (SELECT f.id FROM wedding_files f WHERE f.id = $8 AND f.wedding_id = $2 AND f.vendor_id = $1 FOR KEY SHARE)
             FROM vendors WHERE id = $1 AND wedding_id = $2
             RETURNING ${PAYMENT_COLUMNS}, (SELECT name FROM vendors WHERE id = $1) AS vendor_name;`,
            [vendorId, weddingId, label, amount, dueDate, paidOn, note, fileId]
        );
        const payment = result.rows[0];
        if (!payment) return null;
        // The due date is part of adding it; only a payment added as already paid says so too.
        await recordPaymentChange(
            client,
            weddingId,
            actor,
            { ...payment, amount: null, due_date: null, paid_on: null },
            label,
            { amount, dueDate: null, paidOn }
        );
        return payment;
    });

const PERCENT = 100;

/**
 * The deposit and final payment that cover what a contract still has unscheduled (REQ-116),
 * worked out in whole cents so the two always add up to it exactly.
 * @param {{contractTotal: number, scheduled: number, deposit: {kind: 'percent'|'amount', value: number}|null}} plan
 *   A percentage is of the whole contract.
 * @returns {{deposit: number|null, final: number}|'nothing_left'|'deposit_too_large'} deposit is null
 *   without one; 'deposit_too_large' when it would leave nothing for the final payment.
 */
const splitContract = ({ contractTotal, scheduled, deposit }) => {
    const left = toCents(contractTotal) - toCents(scheduled);
    if (left <= 0) return 'nothing_left';
    if (!deposit) return { deposit: null, final: left / CENTS_PER_UNIT };
    const wanted =
        deposit.kind === 'percent'
            ? Math.round((toCents(contractTotal) * toCents(deposit.value)) / (PERCENT * CENTS_PER_UNIT))
            : toCents(deposit.value);
    if (wanted >= left) return 'deposit_too_large';
    // A tiny share of a tiny contract rounds to nothing: then there is only the final payment.
    if (wanted === 0) return { deposit: null, final: left / CENTS_PER_UNIT };
    return { deposit: wanted / CENTS_PER_UNIT, final: (left - wanted) / CENTS_PER_UNIT };
};

/**
 * Schedules everything a vendor's contract still has unscheduled as a deposit and a final
 * payment, in one transaction. The vendor is locked and its figures read under the lock (adding a
 * payment waits for it too), so sending the form twice can't schedule the same money twice.
 * @param {string} vendorId
 * @param {string} weddingId
 * @param {{deposit: {kind: 'percent'|'amount', value: number}|null, depositLabel: string, depositDue: string|null, finalLabel: string, finalDue: string|null}} plan - Already validated.
 * @param {{userId: string, name: string}} actor - Who is making the change, for the money history.
 * @returns {Promise<'planned'|'nothing_left'|'deposit_too_large'|null>} Null when the vendor is not in this wedding.
 */
const createPaymentPlan = (vendorId, weddingId, plan, actor) =>
    withTransaction(async (client) => {
        const vendor = await lockVendorContract(client, vendorId, weddingId);
        if (!vendor) return null;
        const scheduled = await client.query(
            'SELECT COALESCE(SUM(amount), 0) AS total FROM vendor_payments WHERE vendor_id = $1 AND wedding_id = $2;',
            [vendorId, weddingId]
        );
        const split = splitContract({
            contractTotal: vendor.contract_total,
            scheduled: scheduled.rows[0].total,
            deposit: plan.deposit
        });
        if (typeof split === 'string') return split;
        const payments = [
            { label: plan.depositLabel, amount: split.deposit, dueDate: plan.depositDue },
            { label: plan.finalLabel, amount: split.final, dueDate: plan.finalDue }
        ].filter(({ amount }) => amount !== null);
        for (const { label, amount, dueDate } of payments) {
            await client.query(
                `INSERT INTO vendor_payments (wedding_id, vendor_id, label, amount, due_date, created_at)
                 VALUES ($1, $2, $3, $4, $5, clock_timestamp());`,
                [weddingId, vendorId, label, amount, dueDate]
            );
            await recordMoneyChanges(client, weddingId, actor, [
                { subject: 'payment', name: label, vendorId, vendorName: vendor.name, before: null, after: amount }
            ]);
        }
        return 'planned';
    });

/**
 * @param {string} id
 * @param {string} weddingId
 * @param {{label: string|null, amount: number, dueDate: string|null, paidOn: string|null, note: string|null, fileId: string|null}} data - Already validated.
 * @param {{userId: string, name: string}} actor - Who is making the change, for the money history.
 * @returns {Promise<{id: string, vendor_id: string}|null>}
 */
const updatePayment = (id, weddingId, { label, amount, dueDate, paidOn, note, fileId }, actor) =>
    withTransaction(async (client) => {
        const previous = await lockPayment(client, id, weddingId);
        if (!previous) return null;
        const result = await client.query(
            `UPDATE vendor_payments SET label = $3, amount = $4, due_date = $5, paid_on = $6, note = $7,
                    file_id = (SELECT f.id FROM wedding_files f
                               WHERE f.id = $8 AND f.wedding_id = $2 AND f.vendor_id = vendor_payments.vendor_id FOR KEY SHARE)
             WHERE id = $1 AND wedding_id = $2 RETURNING ${PAYMENT_COLUMNS};`,
            [id, weddingId, label, amount, dueDate, paidOn, note, fileId]
        );
        await recordPaymentChange(client, weddingId, actor, previous, label, { amount, dueDate, paidOn });
        return result.rows[0];
    });

/**
 * Marks a payment paid on a date (keeping an existing paid date), or unpaid (null).
 * @param {string} id
 * @param {string} weddingId
 * @param {string|null} paidOn - YYYY-MM-DD or null.
 * @param {{userId: string, name: string}} actor - Who is making the change, for the money history.
 * @returns {Promise<{id: string, vendor_id: string}|null>}
 */
const setPaymentPaid = (id, weddingId, paidOn, actor) =>
    withTransaction(async (client) => {
        const previous = await lockPayment(client, id, weddingId);
        if (!previous) return null;
        // Marking paid keeps a paid date that is already set (a page loaded before someone entered
        // the real date must not overwrite it); marking unpaid clears it.
        const kept = paidOn === null ? null : (previous.paid_on ?? paidOn);
        const result = await client.query(
            `UPDATE vendor_payments SET paid_on = $3 WHERE id = $1 AND wedding_id = $2 RETURNING ${PAYMENT_COLUMNS};`,
            [id, weddingId, kept]
        );
        await recordPaymentChange(client, weddingId, actor, previous, result.rows[0].label, {
            amount: previous.amount,
            dueDate: previous.due_date,
            paidOn: kept
        });
        return result.rows[0];
    });

/**
 * @param {string} id
 * @param {string} weddingId
 * @param {{userId: string, name: string}} actor - Who is making the change, for the money history.
 * @returns {Promise<{vendor_id: string, vendor_name: string}|null>} The deleted payment's vendor (its name
 *   for the activity log), or null if nothing was deleted.
 */
const deletePayment = (id, weddingId, actor) =>
    withTransaction(async (client) => {
        const result = await client.query(
            `DELETE FROM vendor_payments p WHERE p.id = $1 AND p.wedding_id = $2
             RETURNING p.vendor_id, (SELECT v.name FROM vendors v WHERE v.id = p.vendor_id) AS vendor_name, p.label, p.amount;`,
            [id, weddingId]
        );
        if (result.rowCount === 0) return null;
        const { vendor_id: vendorId, vendor_name: vendorName, label, amount } = result.rows[0];
        await recordMoneyChanges(client, weddingId, actor, [
            { subject: 'payment', name: label, vendorId, vendorName, before: amount, after: null }
        ]);
        return { vendor_id: vendorId, vendor_name: vendorName };
    });

const CENTS_PER_UNIT = 100;
const toCents = (amount) => Math.round((amount ?? 0) * CENTS_PER_UNIT);

/**
 * The totals of a "what if": the tried category plans plus guests × cost per guest (either on top,
 * or standing in for one category's plan), next to the saved plans and the budget limit, worked
 * out in whole cents so no fraction of a cent creeps in.
 * @param {{plans: Array<{id: string, planned: number|null}>, savedPlans: Array<number|null>, guests: number|null, perGuest: number|null, perGuestFor?: string|null, limit?: number}} tried
 *   savedPlans lines up with plans; a limit of 0 means none is set.
 * @returns {{perGuestTotal: number, total: number, plannedNow: number, difference: number, left: number|null, changed: Array<{id: string, planned: number|null, fromGuests: boolean}>}}
 *   left: what the limit leaves (negative when over), null without a limit. changed: the plans
 *   that differ from the saved ones, which are all that "keep" should save.
 */
const whatIfTotals = ({ plans, savedPlans, guests, perGuest, perGuestFor = null, limit = 0 }) => {
    const perGuestCents = guests !== null && perGuest !== null ? guests * toCents(perGuest) : 0;
    const replaces = perGuestCents > 0 && plans.some((row) => row.id === perGuestFor);
    const tried = plans.map((row) => {
        const fromGuests = replaces && row.id === perGuestFor;
        const cents = fromGuests ? perGuestCents : row.planned === null ? null : toCents(row.planned);
        return { id: row.id, cents, fromGuests };
    });
    const totalCents = tried.reduce((sum, row) => sum + (row.cents ?? 0), 0) + (replaces ? 0 : perGuestCents);
    const nowCents = savedPlans.reduce((sum, planned) => sum + toCents(planned), 0);
    const toAmount = (cents) => (cents === null ? null : cents / CENTS_PER_UNIT);
    return {
        perGuestTotal: toAmount(perGuestCents),
        total: toAmount(totalCents),
        plannedNow: toAmount(nowCents),
        difference: toAmount(totalCents - nowCents),
        left: limit > 0 ? toAmount(toCents(limit) - totalCents) : null,
        changed: tried
            .filter((row, index) => row.cents !== (savedPlans[index] === null ? null : toCents(savedPlans[index])))
            .map((row) => ({ id: row.id, planned: toAmount(row.cents), fromGuests: row.fromGuests }))
    };
};

export {
    whatIfTotals,
    findVendorMoney,
    findMoneySummary,
    findContractRows,
    findCommittedByWedding,
    findBudgetCategoryTotals,
    findDuplicateExpenseHints,
    findPaymentsDue,
    findBudgetOverview,
    findPlannerPaymentsDue,
    countPlannerOverdue,
    findPayments,
    findWeddingPayments,
    findPayment,
    createPayment,
    createPaymentPlan,
    splitContract,
    updatePayment,
    setPaymentPaid,
    deletePayment
};
