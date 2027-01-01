import {
    COUNTED_STATUS,
    MAX_PROPOSALS_PER_VENDOR,
    MIN_VENDORS_TO_COMPARE,
    UNCOMPARABLE_CATEGORIES
} from '../constants.js';
import db, { withTransaction } from './db.js';
import { recordMoneyChanges } from './money-changes.js';
import { lockVendorContract } from './vendors.js';

// The file join is scoped to the same wedding and vendor, so a link never shows someone else's file.
const PROPOSAL_SELECT = `SELECT p.id, p.vendor_id, p.title, p.amount::float AS amount, p.valid_until, p.notes, p.status,
                                p.file_id, f.name AS file_name
                         FROM vendor_proposals p
                         LEFT JOIN wedding_files f
                           ON f.id = p.file_id AND f.wedding_id = p.wedding_id AND f.vendor_id = p.vendor_id`;

/**
 * A vendor's proposals, newest first. Amounts are for comparing only: they are never summed into
 * the budget (money comes from models/payments.js).
 * @param {string} vendorId
 * @param {string} weddingId
 * @returns {Promise<Array<Object>>}
 */
const findProposals = async (vendorId, weddingId) => {
    const result = await db.query(
        `${PROPOSAL_SELECT} WHERE p.vendor_id = $1 AND p.wedding_id = $2 ORDER BY p.created_at DESC, p.id;`,
        [vendorId, weddingId]
    );
    return result.rows;
};

/**
 * One proposal of the wedding, with its file's name.
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findProposal = async (id, weddingId) => {
    const result = await db.query(`${PROPOSAL_SELECT} WHERE p.id = $1 AND p.wedding_id = $2;`, [id, weddingId]);
    return result.rows[0] ?? null;
};

/**
 * How many proposals each vendor of the wedding has, for the vendor list.
 * @param {string} weddingId
 * @returns {Promise<Map<string, number>>} vendor id -> count
 */
const countProposalsByVendor = async (weddingId) => {
    const result = await db.query(
        'SELECT vendor_id, COUNT(*)::int AS count FROM vendor_proposals WHERE wedding_id = $1 GROUP BY vendor_id;',
        [weddingId]
    );
    return new Map(result.rows.map((row) => [row.vendor_id, row.count]));
};

/**
 * Adds a proposal, unless the vendor already has MAX_PROPOSALS_PER_VENDOR. Locking the vendor row
 * first keeps two quick submits from both slipping past the limit.
 * @param {string} vendorId - Belongs to weddingId (checked by the caller).
 * @param {string} weddingId
 * @param {{title: string, amount: number|null, validUntil: string|null, fileId: string|null, notes: string|null}} values
 *        Already validated; fileId is one of this vendor's files.
 * @returns {Promise<{id: string, title: string}|null>} Null when the limit is reached.
 */
const createProposal = (vendorId, weddingId, values) =>
    withTransaction(async (client) => {
        await client.query('SELECT 1 FROM vendors WHERE id = $1 AND wedding_id = $2 FOR UPDATE;', [
            vendorId,
            weddingId
        ]);
        const result = await client.query(
            `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, amount, valid_until, file_id, notes)
             SELECT $1, $2, $3, $4, $5, $6, $7
             WHERE (SELECT COUNT(*) FROM vendor_proposals WHERE wedding_id = $1 AND vendor_id = $2) < $8
             RETURNING id, title;`,
            [
                weddingId,
                vendorId,
                values.title,
                values.amount,
                values.validUntil,
                values.fileId,
                values.notes,
                MAX_PROPOSALS_PER_VENDOR
            ]
        );
        return result.rows[0] ?? null;
    });

/**
 * Marks a proposal received, accepted or declined, if it belongs to the wedding.
 * @param {string} id
 * @param {string} weddingId
 * @param {string} status - One of PROPOSAL_STATUSES.
 * @returns {Promise<{id: string, vendor_id: string, title: string}|null>}
 */
const setProposalStatus = async (id, weddingId, status) => {
    const result = await db.query(
        'UPDATE vendor_proposals SET status = $3 WHERE id = $1 AND wedding_id = $2 RETURNING id, vendor_id, title;',
        [id, weddingId, status]
    );
    return result.rows[0] ?? null;
};

/**
 * Accepts a proposal, declines the vendor's other open ones and, when `book` is set and it has an
 * amount, books its vendor at that amount (contract total + Booked), so the budget counts it. One
 * transaction: all of it happens or none.
 * @param {string} id
 * @param {string} weddingId
 * @param {{book: boolean, actor: {userId: string, name: string}}} options - actor: who accepts it, for the money history.
 * @param {import('pg').PoolClient} [outer] - The caller's transaction (it adds the booked vendor's
 *   tasks in the same one); without it, the proposal gets a transaction of its own.
 * @returns {Promise<{id: string, vendor_id: string, title: string, booked: boolean, vendor: {id: string, name: string, category: string, status: string, previous_status: string}|null}|null>}
 *   Null when not in this wedding; `vendor` is the booked vendor, with its status before.
 */
const acceptProposal = (id, weddingId, { book, actor }, outer = null) => {
    const work = async (client) => {
        const result = await client.query(
            `UPDATE vendor_proposals SET status = 'accepted' WHERE id = $1 AND wedding_id = $2
             RETURNING id, vendor_id, title, amount::float AS amount;`,
            [id, weddingId]
        );
        const proposal = result.rows[0];
        if (!proposal) return null;
        // One quote taken: the vendor's other open quotes are answered too (CLD-006). Ones already
        // accepted earlier stay as they were.
        await client.query(
            `UPDATE vendor_proposals SET status = 'declined'
             WHERE vendor_id = $1 AND wedding_id = $2 AND id <> $3 AND status = 'received';`,
            [proposal.vendor_id, weddingId, proposal.id]
        );
        const booked = book && proposal.amount !== null;
        if (!booked) return { ...proposal, booked, vendor: null };
        const previous = await lockVendorContract(client, proposal.vendor_id, weddingId);
        // The self-join reads the status from before the UPDATE: only a newly booked vendor gets tasks.
        const vendor = await client.query(
            `UPDATE vendors v SET contract_total = $3, status = $4
             FROM vendors prev WHERE prev.id = v.id AND v.id = $1 AND v.wedding_id = $2
             RETURNING v.id, v.name, v.category, v.status, prev.status AS previous_status;`,
            [proposal.vendor_id, weddingId, proposal.amount, COUNTED_STATUS]
        );
        await recordMoneyChanges(client, weddingId, actor, [
            {
                subject: 'contract',
                vendorId: proposal.vendor_id,
                vendorName: previous.name,
                before: previous.contract_total,
                after: proposal.amount
            }
        ]);
        return { ...proposal, booked, vendor: vendor.rows[0] ?? null };
    };
    return outer ? work(outer) : withTransaction(work);
};

/**
 * Deletes a proposal, if it belongs to the wedding (its file stays).
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<{vendor_id: string, title: string}|null>} The deleted proposal's vendor and title, or null.
 */
const deleteProposal = async (id, weddingId) => {
    const result = await db.query(
        'DELETE FROM vendor_proposals WHERE id = $1 AND wedding_id = $2 RETURNING vendor_id, title;',
        [id, weddingId]
    );
    return result.rows[0] ?? null;
};

/**
 * Vendors of one category side by side, each with its proposals (newest first). Nothing is summed:
 * amounts are shown for comparing, and money still comes from models/payments.js.
 * @param {string} weddingId
 * @param {string} category - Already validated against VENDOR_CATEGORIES.
 * @returns {Promise<Array<Object>>} Vendors alphabetically, each with a `proposals` array.
 */
const findVendorComparison = async (weddingId, category) => {
    const result = await db.query(
        `SELECT v.id, v.name, v.status, v.availability, v.hold_until,
                v.contract_total::float AS contract_total,
                COALESCE(
                    (SELECT json_agg(json_build_object('id', p.id, 'title', p.title, 'amount', p.amount::float,
                                                       'valid_until', to_char(p.valid_until, 'YYYY-MM-DD'),
                                                       'status', p.status)
                                     ORDER BY p.created_at DESC, p.id)
                     FROM vendor_proposals p
                     WHERE p.vendor_id = v.id AND p.wedding_id = v.wedding_id),
                    '[]'::json) AS proposals
         FROM vendors v
         WHERE v.wedding_id = $1 AND v.category = $2
         ORDER BY LOWER(v.name) ASC, v.id ASC;`,
        [weddingId, category]
    );
    return result.rows;
};

/**
 * Categories with at least two vendors, the ones worth comparing (not catch-alls like "Other").
 * @param {string} weddingId
 * @returns {Promise<Array<string>>}
 */
const findComparableCategories = async (weddingId) => {
    const result = await db.query(
        `SELECT category FROM vendors
         WHERE wedding_id = $1 AND category IS NOT NULL AND NOT (category = ANY($3::text[]))
         GROUP BY category HAVING COUNT(*) >= $2 ORDER BY category;`,
        [weddingId, MIN_VENDORS_TO_COMPARE, UNCOMPARABLE_CATEGORIES]
    );
    return result.rows.map((row) => row.category);
};

export {
    findVendorComparison,
    findComparableCategories,
    acceptProposal,
    findProposals,
    findProposal,
    countProposalsByVendor,
    createProposal,
    setProposalStatus,
    deleteProposal
};
