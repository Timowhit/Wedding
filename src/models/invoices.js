import { INVOICE_DUE_DAYS, MAX_INVOICE_INSTALLMENTS, MAX_INVOICE_LINES, MAX_INVOICE_PAYMENTS } from '../constants.js';
import db, { withTransaction } from './db.js';
import { refundTooLarge } from '../utils/invoices.js';

/**
 * Invoices a planner sends a wedding's clients. Every query is scoped by wedding_id; lines,
 * installments and payments are reached only through an invoice of that wedding. Totals are
 * worked out by summarizeInvoice (utils/invoices.js), never in SQL.
 */

// The issuer's name and email are the ones kept when the invoice was issued (CLD-036), so a later
// rename or email change never rewrites an invoice the couple already has.
const INVOICE_COLUMNS = `i.id, i.wedding_id, i.number, i.title, to_char(i.issued_on, 'YYYY-MM-DD') AS issued_on,
    to_char(i.due_on, 'YYYY-MM-DD') AS due_on, i.notes, i.voided_at, i.void_reason, i.issuer_id,
    i.issuer_name, i.issuer_email, i.currency, i.discount_kind, i.discount_value`;

/** Loads the lines, installments and payments of the given invoices and attaches them. */
const attachItems = async (invoices, client = db) => {
    if (invoices.length === 0) return invoices;
    const ids = invoices.map((invoice) => invoice.id);
    const [lines, installments, payments] = await Promise.all([
        client.query(
            `SELECT id, invoice_id, description, quantity, unit_price, tax_name, tax_rate FROM invoice_lines
             WHERE invoice_id = ANY($1) ORDER BY created_at, id;`,
            [ids]
        ),
        client.query(
            `SELECT id, invoice_id, label, amount, to_char(due_on, 'YYYY-MM-DD') AS due_on FROM invoice_installments
             WHERE invoice_id = ANY($1) ORDER BY due_on, created_at, id;`,
            [ids]
        ),
        client.query(
            `SELECT id, invoice_id, receipt_no, kind, amount, to_char(received_on, 'YYYY-MM-DD') AS received_on,
                    method, note
             FROM invoice_payments WHERE invoice_id = ANY($1) ORDER BY received_on, receipt_no;`,
            [ids]
        )
    ]);
    const of = (rows, id) => rows.filter((row) => row.invoice_id === id);
    return invoices.map((invoice) => ({
        ...invoice,
        voided: invoice.voided_at !== null,
        lines: of(lines.rows, invoice.id),
        installments: of(installments.rows, invoice.id),
        payments: of(payments.rows, invoice.id)
    }));
};

/**
 * A wedding's invoices, newest first, each with its lines, installments and payments.
 * @param {string} weddingId
 * @returns {Promise<Array<Object>>}
 */
const findInvoices = async (weddingId) => {
    const result = await db.query(
        `SELECT ${INVOICE_COLUMNS} FROM invoices i LEFT JOIN users u ON u.id = i.issuer_id
         WHERE i.wedding_id = $1 ORDER BY i.issued_on DESC, i.number DESC;`,
        [weddingId]
    );
    return attachItems(result.rows);
};

/**
 * One invoice of the wedding with its items and the issuing planner's business name.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findInvoice = async (id, weddingId) => {
    const result = await db.query(
        `SELECT ${INVOICE_COLUMNS} FROM invoices i LEFT JOIN users u ON u.id = i.issuer_id
         WHERE i.id = $1 AND i.wedding_id = $2;`,
        [id, weddingId]
    );
    const [invoice] = await attachItems(result.rows);
    return invoice ?? null;
};

/**
 * Who issues a wedding's invoices: its owner when that is a planner account (assistants and the
 * couple's own accounts never issue in their own name). Null when the owner is not a planner.
 * @param {string} weddingId
 * @returns {Promise<string|null>} The issuing planner's user id.
 */
const findInvoiceIssuer = async (weddingId) => {
    const result = await db.query(
        `SELECT u.id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
         WHERE wm.wedding_id = $1 AND wm.role = 'owner' AND u.account_type = 'planner';`,
        [weddingId]
    );
    return result.rows[0]?.id ?? null;
};

/**
 * Creates an invoice numbered from the issuing planner's own sequence, in their default currency
 * (CLD-035), with a first line (from a package) if given. The planner's row is locked while the number is taken, so two invoices
 * never share one.
 * @param {string} weddingId
 * @param {string} issuerId
 * @param {{title: string, issuedOn: string, dueOn: string|null, notes: string|null, line: {description: string, quantity: number, unitPrice: number}|null}} invoice
 *   dueOn null means INVOICE_DUE_DAYS after the issue date. The issuer's name and email are kept as they are now.
 * @param {import('pg').PoolClient} [joined] - Join an existing transaction instead of starting one.
 * @returns {Promise<{id: string, number: number}>}
 */
const createInvoice = (weddingId, issuerId, { title, issuedOn, dueOn = null, notes, line }, joined) => {
    const create = async (client) => {
        const counter = await client.query(
            `UPDATE users SET next_invoice_number = next_invoice_number + 1 WHERE id = $1
             RETURNING next_invoice_number - 1 AS number, COALESCE(NULLIF(business_name, ''), display_name) AS name, email,
                       invoice_currency;`,
            [issuerId]
        );
        const { number, name, email, invoice_currency: currency } = counter.rows[0];
        // The planner's default currency is copied, so changing it later never changes this invoice.
        const created = await client.query(
            `INSERT INTO invoices (wedding_id, issuer_id, number, title, issued_on, due_on, notes, issuer_name, issuer_email, currency)
             VALUES ($1, $2, $3, $4, $5::date, COALESCE($6::date, $5::date + $9::int), $7, $8, $10, $11) RETURNING id;`,
            [weddingId, issuerId, number, title, issuedOn, dueOn, notes, name, INVOICE_DUE_DAYS, email, currency]
        );
        const { id } = created.rows[0];
        if (line) {
            await client.query(
                `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price) VALUES ($1, $2, $3, $4);`,
                [id, line.description, line.quantity, line.unitPrice]
            );
        }
        return { id, number };
    };
    return joined ? create(joined) : withTransaction(create);
};

/**
 * Changes an open invoice's title, dates and notes. The issuer stays as issued.
 * @param {string} id
 * @param {string} weddingId
 * @param {{title: string, issuedOn: string, dueOn: string|null, notes: string|null}} invoice
 *   dueOn null means INVOICE_DUE_DAYS after the (new) issue date.
 * @returns {Promise<boolean>} False when it is missing or void.
 */
const updateInvoice = async (id, weddingId, { title, issuedOn, dueOn = null, notes }) => {
    const result = await db.query(
        `UPDATE invoices SET title = $3, issued_on = $4::date, due_on = COALESCE($6::date, $4::date + $7::int),
                notes = $5, updated_at = NOW()
         WHERE id = $1 AND wedding_id = $2 AND voided_at IS NULL;`,
        [id, weddingId, title, issuedOn, notes, dueOn, INVOICE_DUE_DAYS]
    );
    return result.rowCount > 0;
};

/**
 * Adds one row to an open invoice of this wedding, below its limit. The invoice row is locked
 * first, so two adds at once cannot pass the limit and an add cannot race a delete of the invoice.
 */
const addToOpenInvoice = (table, invoiceId, weddingId, limit, insert, values, joined) => {
    const add = async (client) => {
        const invoice = await client.query(
            `SELECT 1 FROM invoices WHERE id = $1 AND wedding_id = $2 AND voided_at IS NULL FOR UPDATE;`,
            [invoiceId, weddingId]
        );
        if (invoice.rowCount === 0) return false;
        const count = await client.query(`SELECT COUNT(*)::int AS n FROM ${table} WHERE invoice_id = $1;`, [invoiceId]);
        if (count.rows[0].n >= limit) return false;
        await client.query(insert, [invoiceId, ...values]);
        return true;
    };
    return joined ? add(joined) : withTransaction(add);
};

/**
 * Adds a line (what is charged) to an open invoice.
 * @param {string} invoiceId
 * @param {string} weddingId
 * @param {{description: string, quantity: number, unitPrice: number, taxName?: string|null, taxRate?: number|string|null}} line
 *   taxName and taxRate are copied from the planner's tax rate (CLD-035), so a later change to the rate leaves the line as charged.
 * @returns {Promise<boolean>} False when the invoice is missing, void or full.
 */
const addInvoiceLine = (invoiceId, weddingId, { description, quantity, unitPrice, taxName = null, taxRate = null }) =>
    addToOpenInvoice(
        'invoice_lines',
        invoiceId,
        weddingId,
        MAX_INVOICE_LINES,
        `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price, tax_name, tax_rate)
         VALUES ($1, $2, $3, $4, $5, $6);`,
        [description, quantity, unitPrice, taxName, taxRate]
    );

/**
 * Sets or takes off the one discount of an open invoice (CLD-035).
 * @param {string} id
 * @param {string} weddingId
 * @param {{kind: 'amount'|'percent'|null, value: number|null}} discount - Both null take it off.
 * @returns {Promise<boolean>} False when the invoice is missing or void.
 */
const setInvoiceDiscount = async (id, weddingId, { kind, value }) => {
    const result = await db.query(
        `UPDATE invoices SET discount_kind = $3, discount_value = $4, updated_at = NOW()
         WHERE id = $1 AND wedding_id = $2 AND voided_at IS NULL;`,
        [id, weddingId, kind, value]
    );
    return result.rowCount > 0;
};

/**
 * Adds an installment (an amount due on a date) to an open invoice's payment schedule.
 * @param {string} invoiceId
 * @param {string} weddingId
 * @param {{label: string, amount: number, dueOn: string}} installment
 * @param {import('pg').PoolClient} [joined] - Join an existing transaction instead of starting one.
 * @returns {Promise<boolean>} False when the invoice is missing, void or full.
 */
const addInstallment = (invoiceId, weddingId, { label, amount, dueOn }, joined) =>
    addToOpenInvoice(
        'invoice_installments',
        invoiceId,
        weddingId,
        MAX_INVOICE_INSTALLMENTS,
        'INSERT INTO invoice_installments (invoice_id, label, amount, due_on) VALUES ($1, $2, $3, $4);',
        [label, amount, dueOn],
        joined
    );

/**
 * Records a payment received (or a refund given), numbered for its receipt. Refunds are also
 * recorded on a void invoice, since a cancelled wedding is when money goes back.
 * @param {string} invoiceId
 * @param {string} weddingId
 * @param {{kind: 'payment'|'refund', amount: number, receivedOn: string, method: string, note: string|null}} payment
 * @returns {Promise<{id: string, receiptNo: number}|{refused: 'refundTooLarge'}|null>} Null when
 *   the invoice is missing, full, or void (for a payment); refused when a refund is more than what
 *   was paid and not yet refunded.
 */
const addInvoicePayment = (invoiceId, weddingId, { kind, amount, receivedOn, method, note }) =>
    withTransaction(async (client) => {
        const invoice = await client.query(
            `SELECT voided_at FROM invoices WHERE id = $1 AND wedding_id = $2 FOR UPDATE;`,
            [invoiceId, weddingId]
        );
        const row = invoice.rows[0];
        if (!row || (row.voided_at && kind === 'payment')) return null;
        const existing = await client.query(`SELECT kind, amount FROM invoice_payments WHERE invoice_id = $1;`, [
            invoiceId
        ]);
        if (existing.rowCount >= MAX_INVOICE_PAYMENTS) return null;
        if (kind === 'refund' && refundTooLarge(existing.rows, amount)) return { refused: 'refundTooLarge' };
        // The invoice's own counter, so a deleted payment's receipt number is never given out again.
        const counter = await client.query(
            `UPDATE invoices SET next_receipt_no = next_receipt_no + 1 WHERE id = $1
             RETURNING next_receipt_no - 1 AS receipt_no;`,
            [invoiceId]
        );
        const receiptNo = counter.rows[0].receipt_no;
        const created = await client.query(
            `INSERT INTO invoice_payments (invoice_id, receipt_no, kind, amount, received_on, method, note)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id;`,
            [invoiceId, receiptNo, kind, amount, receivedOn, method, note]
        );
        return { id: created.rows[0].id, receiptNo };
    });

/**
 * Records a payment a couple made online (CLD-033), once per Stripe Checkout Session: the Connect
 * webhook and the couple's return from Checkout may both report it. The money has already been
 * taken, so it is recorded even if the invoice was voided or filled up meanwhile (the planner then
 * sees it and can refund it). Locks the invoice row like every other add.
 * @param {string} invoiceId
 * @param {string} weddingId
 * @param {{sessionId: string, paymentIntent: string|null, amount: number, receivedOn: string}} payment -
 *   amount in the invoice's currency; the PaymentIntent lets a later Stripe refund find this payment.
 * @returns {Promise<{id: string, receiptNo: number, created: boolean}|null>} Null when the invoice is gone.
 */
const recordOnlinePayment = (invoiceId, weddingId, { sessionId, paymentIntent = null, amount, receivedOn }) =>
    withTransaction(async (client) => {
        const invoice = await client.query(`SELECT id FROM invoices WHERE id = $1 AND wedding_id = $2 FOR UPDATE;`, [
            invoiceId,
            weddingId
        ]);
        if (invoice.rowCount === 0) return null;
        const seen = await client.query(`SELECT id, receipt_no FROM invoice_payments WHERE stripe_session_id = $1;`, [
            sessionId
        ]);
        if (seen.rowCount > 0) return { id: seen.rows[0].id, receiptNo: seen.rows[0].receipt_no, created: false };
        const counter = await client.query(
            `UPDATE invoices SET next_receipt_no = next_receipt_no + 1 WHERE id = $1
             RETURNING next_receipt_no - 1 AS receipt_no;`,
            [invoiceId]
        );
        const receiptNo = counter.rows[0].receipt_no;
        const created = await client.query(
            `INSERT INTO invoice_payments
                 (invoice_id, receipt_no, kind, amount, received_on, method, stripe_session_id, stripe_payment_intent)
             VALUES ($1, $2, 'payment', $3, $4, 'card', $5, $6) RETURNING id;`,
            [invoiceId, receiptNo, amount, receivedOn, sessionId, paymentIntent]
        );
        return { id: created.rows[0].id, receiptNo, created: true };
    });

/**
 * The invoice an online payment was made on, found by its Stripe PaymentIntent, with the issuing
 * planner so a webhook can check a refund came from that planner's own account.
 * @param {string} paymentIntent
 * @returns {Promise<{id: string, wedding_id: string, issuer_id: string|null, currency: string, time_zone: string|null}|null>}
 */
const findInvoiceForStripePayment = async (paymentIntent) => {
    const result = await db.query(
        `SELECT i.id, i.wedding_id, i.issuer_id, i.currency, w.time_zone
         FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id JOIN weddings w ON w.id = i.wedding_id
         WHERE p.stripe_payment_intent = $1 AND p.kind = 'payment'
         LIMIT 1;`,
        [paymentIntent]
    );
    return result.rows[0] ?? null;
};

/**
 * Records a refund the planner made in Stripe (CLD-033), once per Stripe refund: Stripe reports
 * a refund more than once as it changes. The money has already gone back to the couple, so it is
 * recorded whatever the invoice's state, and is not checked against what was paid. Locks the
 * invoice row like every other add.
 * @param {string} invoiceId
 * @param {string} weddingId
 * @param {{refundId: string, amount: number, receivedOn: string}} refund - amount in the invoice's currency.
 * @returns {Promise<{receiptNo: number, created: boolean}|null>} Null when the invoice is gone.
 */
const recordStripeRefund = (invoiceId, weddingId, { refundId, amount, receivedOn }) =>
    withTransaction(async (client) => {
        const invoice = await client.query(`SELECT id FROM invoices WHERE id = $1 AND wedding_id = $2 FOR UPDATE;`, [
            invoiceId,
            weddingId
        ]);
        if (invoice.rowCount === 0) return null;
        const seen = await client.query(`SELECT receipt_no FROM invoice_payments WHERE stripe_refund_id = $1;`, [
            refundId
        ]);
        if (seen.rowCount > 0) return { receiptNo: seen.rows[0].receipt_no, created: false };
        const counter = await client.query(
            `UPDATE invoices SET next_receipt_no = next_receipt_no + 1 WHERE id = $1
             RETURNING next_receipt_no - 1 AS receipt_no;`,
            [invoiceId]
        );
        const receiptNo = counter.rows[0].receipt_no;
        await client.query(
            `INSERT INTO invoice_payments (invoice_id, receipt_no, kind, amount, received_on, method, stripe_refund_id)
             VALUES ($1, $2, 'refund', $3, $4, 'card', $5);`,
            [invoiceId, receiptNo, amount, receivedOn, refundId]
        );
        return { receiptNo, created: true };
    });

/**
 * Takes off a refund recorded from Stripe when Stripe says it failed afterwards: the money went
 * back to the planner's balance, so the couple's payment stands.
 * @param {string} refundId
 * @param {string} invoiceId - The invoice the refund was matched to; nothing else is touched.
 * @returns {Promise<boolean>} Whether a recorded refund was removed.
 */
const removeStripeRefund = async (refundId, invoiceId) => {
    const result = await db.query(
        `DELETE FROM invoice_payments WHERE stripe_refund_id = $1 AND invoice_id = $2 AND kind = 'refund';`,
        [refundId, invoiceId]
    );
    return result.rowCount > 0;
};

/**
 * The invoice and wedding a Checkout Session was for, with the issuing planner, so a webhook can
 * check the session came from that planner's own account. Looked up by the invoice id the app put
 * in the session's metadata.
 * @param {string} invoiceId
 * @returns {Promise<{id: string, wedding_id: string, issuer_id: string|null, currency: string, number: number, time_zone: string|null}|null>}
 */
const findInvoiceForPayment = async (invoiceId) => {
    const result = await db.query(
        `SELECT i.id, i.wedding_id, i.issuer_id, i.currency, i.number, w.time_zone
         FROM invoices i JOIN weddings w ON w.id = i.wedding_id WHERE i.id = $1;`,
        [invoiceId]
    );
    return result.rows[0] ?? null;
};

/**
 * Builds a delete for one kind of item, reached through an invoice of the wedding. The invoice
 * row is locked, like adds. Only an open invoice changes, except that a refund recorded by
 * mistake on a void invoice can be removed (refunds are what a void invoice still takes).
 */
const deleteItem = (table) => (itemId, invoiceId, weddingId) =>
    withTransaction(async (client) => {
        const kind = table === 'invoice_payments' ? 't.kind' : 'NULL';
        const found = await client.query(
            `SELECT i.voided_at IS NOT NULL AS voided, ${kind} AS kind
             FROM ${table} t JOIN invoices i ON i.id = t.invoice_id
             WHERE t.id = $1 AND t.invoice_id = $2 AND i.wedding_id = $3
             FOR UPDATE OF i;`,
            [itemId, invoiceId, weddingId]
        );
        const row = found.rows[0];
        if (!row) return 'missing';
        if (row.voided && row.kind !== 'refund') return 'void';
        await client.query(`DELETE FROM ${table} WHERE id = $1;`, [itemId]);
        return 'deleted';
    });

/**
 * Removes a line, an installment or a recorded payment (a mistake), on an open invoice; a
 * refund also on a void one.
 * @type {(itemId: string, invoiceId: string, weddingId: string) => Promise<'deleted'|'void'|'missing'>}
 */
const deleteInvoiceLine = deleteItem('invoice_lines');
/** @type {(itemId: string, invoiceId: string, weddingId: string) => Promise<'deleted'|'void'|'missing'>} */
const deleteInstallment = deleteItem('invoice_installments');
/** @type {(itemId: string, invoiceId: string, weddingId: string) => Promise<'deleted'|'void'|'missing'>} */
const deleteInvoicePayment = deleteItem('invoice_payments');

/**
 * Voids an invoice (a cancelled booking): it then owes nothing and changes no more, but stays on
 * record with its payments, and refunds can still be recorded.
 * @param {string} id
 * @param {string} weddingId
 * @param {string|null} reason
 * @returns {Promise<boolean>}
 */
const voidInvoice = async (id, weddingId, reason) => {
    const result = await db.query(
        `UPDATE invoices SET voided_at = NOW(), void_reason = $3, updated_at = NOW()
         WHERE id = $1 AND wedding_id = $2 AND voided_at IS NULL;`,
        [id, weddingId, reason]
    );
    return result.rowCount > 0;
};

/**
 * Deletes an invoice that has no recorded payments (one with payments is voided instead, so the
 * record of money received is kept).
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<{status: 'deleted'|'has-payments'|'missing', number?: string}>} With the
 *          deleted invoice's number, for the activity log.
 */
const deleteInvoice = async (id, weddingId) => {
    const result = await db.query(
        `DELETE FROM invoices i WHERE i.id = $1 AND i.wedding_id = $2
           AND NOT EXISTS (SELECT 1 FROM invoice_payments p WHERE p.invoice_id = i.id)
         RETURNING i.number;`,
        [id, weddingId]
    );
    if (result.rowCount > 0) return { status: 'deleted', number: result.rows[0].number };
    const exists = await db.query(`SELECT 1 FROM invoices WHERE id = $1 AND wedding_id = $2;`, [id, weddingId]);
    return { status: exists.rowCount > 0 ? 'has-payments' : 'missing' };
};

/**
 * Open invoices of the given weddings with their items, for the reminder emails.
 * @param {string[]} weddingIds
 * @returns {Promise<Array<Object>>}
 */
const findOpenInvoicesFor = async (weddingIds) => {
    const result = await db.query(
        `SELECT ${INVOICE_COLUMNS} FROM invoices i LEFT JOIN users u ON u.id = i.issuer_id
         WHERE i.wedding_id = ANY($1) AND i.voided_at IS NULL ORDER BY i.number;`,
        [weddingIds]
    );
    return attachItems(result.rows);
};

// The weddings a planner runs: they are its owner and it is a planner wedding (archived ones
// included). A wedding they only help on as an editor is not theirs to bill.
const PLANNER_INVOICES = `FROM invoices i
         JOIN weddings w ON w.id = i.wedding_id AND w.planner_managed
         JOIN wedding_members wm ON wm.wedding_id = w.id AND wm.user_id = $1 AND wm.role = 'owner'`;

/**
 * Every invoice in one currency of the weddings a planner runs, with items and the wedding's
 * name, for the business view. Figures are never added up across currencies (CLD-035), so the
 * view asks for the currency it shows.
 * @param {string} userId
 * @param {string} currency - ISO 4217 code, usually the viewer's invoice currency.
 * @returns {Promise<Array<Object>>} Invoices as findInvoices returns them, plus `wedding_name`.
 */
const findPlannerInvoices = async (userId, currency) => {
    const result = await db.query(
        `SELECT ${INVOICE_COLUMNS}, w.name AS wedding_name
         ${PLANNER_INVOICES}
         LEFT JOIN users u ON u.id = i.issuer_id
         WHERE i.currency = $2
         ORDER BY i.issued_on, i.number;`,
        [userId, currency]
    );
    return attachItems(result.rows);
};

/**
 * How many invoices of the weddings a planner runs are in another currency, so the business view
 * can say they are left out of its totals.
 * @param {string} userId
 * @param {string} currency
 * @returns {Promise<number>}
 */
const countPlannerInvoicesNotIn = async (userId, currency) => {
    const result = await db.query(
        `SELECT COUNT(*)::int AS count ${PLANNER_INVOICES} WHERE i.currency <> $2 AND i.voided_at IS NULL;`,
        [userId, currency]
    );
    return result.rows[0].count;
};

export {
    findInvoiceIssuer,
    findPlannerInvoices,
    countPlannerInvoicesNotIn,
    findInvoices,
    findInvoice,
    createInvoice,
    updateInvoice,
    addInvoiceLine,
    setInvoiceDiscount,
    addInstallment,
    addInvoicePayment,
    recordOnlinePayment,
    findInvoiceForPayment,
    findInvoiceForStripePayment,
    recordStripeRefund,
    removeStripeRefund,
    deleteInvoiceLine,
    deleteInstallment,
    deleteInvoicePayment,
    voidInvoice,
    deleteInvoice,
    findOpenInvoicesFor
};
