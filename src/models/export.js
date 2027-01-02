import db from './db.js';

/**
 * Data export (CLD-060): every table a person can take away, as explicit columns. Secrets never
 * leave (password hashes, RSVP and calendar tokens, Stripe ids, the inquiry key, invite tokens),
 * nor do internal bookkeeping columns. Dates are YYYY-MM-DD text so no time zone can move them.
 * Each query is scoped to the one wedding or the one account it is asked for.
 */

const day = (column) => `to_char(${column}, 'YYYY-MM-DD') AS ${column.split('.').pop()}`;

/** A wedding's tables: `$1` is the wedding's id. Child rows are reached through their parent. */
const WEDDING_TABLES = Object.freeze([
    {
        name: 'wedding',
        sql: `SELECT w.id, w.name, ${day('w.wedding_date')}, w.time_zone, ${day('w.rsvp_closes_on')}, w.planner_managed,
                     w.archived_at, w.created_at
              FROM weddings w WHERE w.id = $1`
    },
    {
        name: 'members',
        sql: `SELECT COALESCE(u.display_name, '') AS name, u.email, m.role, v.name AS vendor, m.joined_at
              FROM wedding_members m JOIN users u ON u.id = m.user_id
              LEFT JOIN vendors v ON v.id = m.vendor_id AND v.wedding_id = m.wedding_id
              WHERE m.wedding_id = $1 ORDER BY m.joined_at, u.email`
    },
    {
        name: 'guests',
        sql: `SELECT g.id, g.name, g.group_name, g.rsvp, g.rsvp_answered_at, g.plus_one, g.meal, g.diet, g.accessibility,
                     t.name AS table_name, h.name AS hotel, g.custom, g.created_at
              FROM guests g
              LEFT JOIN seating_tables t ON t.id = g.table_id AND t.wedding_id = g.wedding_id
              LEFT JOIN hotel_blocks h ON h.id = g.hotel_block_id AND h.wedding_id = g.wedding_id
              WHERE g.wedding_id = $1 ORDER BY g.created_at, g.id`
    },
    {
        name: 'tables',
        sql: `SELECT id, name, seats, sort_order FROM seating_tables WHERE wedding_id = $1 ORDER BY sort_order, id`
    },
    {
        name: 'gifts',
        sql: `SELECT gi.id, gi.from_name, g.name AS guest, gi.description, ${day('gi.received_on')}, ${day('gi.thanked_on')}
              FROM gifts gi LEFT JOIN guests g ON g.id = gi.guest_id AND g.wedding_id = gi.wedding_id
              WHERE gi.wedding_id = $1 ORDER BY gi.created_at, gi.id`
    },
    {
        name: 'hotels',
        sql: `SELECT id, name, address, rooms, booking_code, booking_url, ${day('book_by')}, notes
              FROM hotel_blocks WHERE wedding_id = $1 ORDER BY created_at, id`
    },
    {
        name: 'vendors',
        sql: `SELECT id, name, category, status, phone, email, website, contract_total, ${day('contract_signed_on')},
                     contract_url, contract_includes, contract_cancellation, availability, ${day('hold_until')},
                     rating, review, notes, custom, created_at
              FROM vendors WHERE wedding_id = $1 ORDER BY created_at, id`
    },
    {
        name: 'vendor-payments',
        sql: `SELECT p.id, v.name AS vendor, p.label, p.amount, ${day('p.due_date')}, ${day('p.paid_on')}, p.note,
                     f.name AS file
              FROM vendor_payments p JOIN vendors v ON v.id = p.vendor_id AND v.wedding_id = p.wedding_id
              LEFT JOIN wedding_files f ON f.id = p.file_id AND f.wedding_id = p.wedding_id AND f.vendor_id = p.vendor_id
              WHERE p.wedding_id = $1 ORDER BY p.due_date NULLS LAST, p.id`
    },
    {
        name: 'vendor-proposals',
        sql: `SELECT pr.id, v.name AS vendor, pr.title, pr.amount, ${day('pr.valid_until')}, pr.status, pr.notes, pr.created_at
              FROM vendor_proposals pr JOIN vendors v ON v.id = pr.vendor_id AND v.wedding_id = pr.wedding_id
              WHERE pr.wedding_id = $1 ORDER BY pr.created_at, pr.id`
    },
    {
        name: 'budget',
        sql: `SELECT 'total' AS kind, NULL AS category, NULL AS name, total AS amount FROM budget_limits WHERE wedding_id = $1
              UNION ALL
              SELECT 'category', name, NULL, planned FROM budget_categories WHERE wedding_id = $1
              UNION ALL
              SELECT 'expense', category, name, amount FROM budget_items WHERE wedding_id = $1`
    },
    {
        name: 'money-changes',
        sql: `SELECT created_at, actor_name AS changed_by, subject, vendor_name AS vendor, name, field, old_amount, new_amount,
                     ${day('old_date')}, ${day('new_date')}
              FROM money_changes WHERE wedding_id = $1 ORDER BY created_at, id`
    },
    {
        name: 'checklist',
        sql: `SELECT id, text, category, priority, ${day('due_date')}, done, custom, created_at
              FROM checklist_tasks WHERE wedding_id = $1 ORDER BY sort_order, created_at, id`
    },
    {
        name: 'schedule',
        sql: `SELECT s.id, s.phase, s.starts_at, s.ends_at, s.title, s.location, v.name AS vendor, s.contact, s.notes,
                     s.contingency, s.done_at, s.vendor_confirmed_at
              FROM schedule_items s LEFT JOIN vendors v ON v.id = s.vendor_id AND v.wedding_id = s.wedding_id
              WHERE s.wedding_id = $1 ORDER BY s.starts_at, s.id`
    },
    {
        name: 'appointments',
        sql: `SELECT a.id, a.title, ${day('a.starts_on')}, a.starts_at, a.ends_at, a.location, a.attendees,
                     v.name AS vendor, a.notes
              FROM appointments a LEFT JOIN vendors v ON v.id = a.vendor_id AND v.wedding_id = a.wedding_id
              WHERE a.wedding_id = $1 ORDER BY a.starts_on, a.starts_at NULLS LAST, a.id`
    },
    {
        name: 'decisions',
        sql: `SELECT id, title, details, ${day('due_date')}, status, comment, answered_at, created_at
              FROM decisions WHERE wedding_id = $1 ORDER BY created_at, id`
    },
    {
        name: 'questionnaires',
        sql: `SELECT id, title, intro, questions, answers, sent_at, answered_at
              FROM wedding_questionnaires WHERE wedding_id = $1 ORDER BY sent_at, id`
    },
    {
        name: 'invoices',
        sql: `SELECT id, number, title, ${day('issued_on')}, ${day('due_on')}, issuer_name, issuer_email, currency, discount_kind, discount_value, notes, voided_at, void_reason, created_at
              FROM invoices WHERE wedding_id = $1 ORDER BY number`
    },
    {
        name: 'invoice-lines',
        sql: `SELECT i.number AS invoice, l.description, l.quantity, l.unit_price, l.tax_name, l.tax_rate
              FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
              WHERE i.wedding_id = $1 ORDER BY i.number, l.created_at, l.id`
    },
    {
        name: 'invoice-installments',
        sql: `SELECT i.number AS invoice, s.label, s.amount, ${day('s.due_on')}
              FROM invoice_installments s JOIN invoices i ON i.id = s.invoice_id
              WHERE i.wedding_id = $1 ORDER BY i.number, s.due_on, s.id`
    },
    {
        name: 'invoice-payments',
        sql: `SELECT i.number AS invoice, p.receipt_no, p.kind, p.amount, ${day('p.received_on')}, p.method, p.note
              FROM invoice_payments p JOIN invoices i ON i.id = p.invoice_id
              WHERE i.wedding_id = $1 ORDER BY i.number, p.receipt_no`
    },
    {
        name: 'music',
        sql: `SELECT COALESCE(s.name, s.preset) AS section, t.track_name, t.artist_name,
                     'https://open.spotify.com/track/' || t.track_id AS spotify_link, t.sort_order
              FROM music_tracks t JOIN music_sections s ON s.id = t.section_id
              WHERE t.wedding_id = $1 ORDER BY s.sort_order, s.created_at, t.sort_order, t.created_at, t.id`
    },
    {
        name: 'inspiration',
        sql: `SELECT alt_desc, full_url, source_link FROM inspiration_photos WHERE wedding_id = $1 ORDER BY sort_order, id`
    },
    {
        name: 'emergency',
        sql: `SELECT venue_contact, venue_phone, venue_address, hospital_name, hospital_phone, hospital_address, notes
              FROM emergency_info WHERE wedding_id = $1`
    },
    {
        name: 'files',
        sql: `SELECT f.id, f.name, f.kind, f.content_type, f.size, v.name AS vendor, f.note, f.created_at
              FROM wedding_files f LEFT JOIN vendors v ON v.id = f.vendor_id AND v.wedding_id = f.wedding_id
              WHERE f.wedding_id = $1 ORDER BY f.created_at, f.id`
    }
]);

/** A person's own data: `$1` is their user id. */
const ACCOUNT_TABLES = Object.freeze([
    {
        name: 'profile',
        sql: `SELECT email, display_name, business_name, language, account_type, plan, subscription_status,
                     reminder_emails, reminder_days, reminder_frequency, monthly_hours, assistants_void_invoices, invoice_currency, created_at
              FROM users WHERE id = $1`
    },
    {
        name: 'weddings',
        sql: `SELECT w.name, ${day('w.wedding_date')}, m.role, m.joined_at
              FROM wedding_members m JOIN weddings w ON w.id = m.wedding_id
              WHERE m.user_id = $1 ORDER BY w.wedding_date NULLS LAST, w.name`
    },
    {
        name: 'leads',
        sql: `SELECT id, name, email, phone, ${day('wedding_date')}, guests, budget, source, stage, ${day('follow_up_on')},
                     notes, via_form, created_at
              FROM leads WHERE user_id = $1 ORDER BY created_at, id`
    },
    {
        name: 'time',
        sql: `SELECT ${day('t.worked_on')}, w.name AS wedding, t.minutes, t.cost_code_name AS service, t.rate, t.note
              FROM time_entries t LEFT JOIN weddings w ON w.id = t.wedding_id
              WHERE t.user_id = $1 ORDER BY t.worked_on, t.created_at, t.id`
    },
    {
        name: 'hourly-rates',
        sql: `SELECT w.name AS wedding, r.rate FROM time_rates r JOIN weddings w ON w.id = r.wedding_id
              WHERE r.user_id = $1 ORDER BY w.name`
    },
    {
        name: 'services',
        sql: `SELECT name, rate FROM cost_codes WHERE user_id = $1 AND agency_id IS NULL ORDER BY name`
    },
    {
        name: 'packages',
        sql: `SELECT name, description, price FROM service_packages WHERE user_id = $1 ORDER BY name`
    },
    {
        name: 'tax-rates',
        sql: `SELECT name, rate FROM tax_rates WHERE user_id = $1 ORDER BY name`
    },
    {
        name: 'templates',
        sql: `SELECT kind, name, items FROM templates WHERE user_id = $1 ORDER BY kind, name`
    },
    {
        name: 'message-templates',
        sql: `SELECT kind, name, subject, body FROM message_templates WHERE user_id = $1 ORDER BY kind, name`
    },
    {
        name: 'questionnaires',
        sql: `SELECT title, intro, questions FROM questionnaires WHERE user_id = $1 ORDER BY title`
    },
    {
        name: 'calendar-events',
        sql: `SELECT title, ${day('starts_on')}, starts_at, ends_at, location, notes
              FROM calendar_events WHERE user_id = $1 ORDER BY starts_on, starts_at NULLS LAST, id`
    }
]);

/**
 * Reads export tables one at a time, handing each to `onTable` before reading the next.
 * @param {ReadonlyArray<{name: string, sql: string}>} tables
 * @param {string} ownerId - The wedding's or the account's id (`$1`).
 * @param {(name: string, columns: string[], rows: Array<Object>) => Promise<void>} onTable
 * @returns {Promise<void>}
 */
const readTables = async (tables, ownerId, onTable) => {
    for (const { name, sql } of tables) {
        const result = await db.query(`${sql};`, [ownerId]);
        await onTable(
            name,
            result.fields.map((field) => field.name),
            result.rows
        );
    }
};

/**
 * Every table of one wedding, for its owner's export.
 * @param {string} weddingId - From req.wedding (the owner's active wedding).
 * @param {(name: string, columns: string[], rows: Array<Object>) => Promise<void>} onTable
 * @returns {Promise<void>}
 */
const readWeddingExport = (weddingId, onTable) => readTables(WEDDING_TABLES, weddingId, onTable);

/**
 * A person's own (account-owned) data, for their export.
 * @param {string} userId - From req.session.user.
 * @param {(name: string, columns: string[], rows: Array<Object>) => Promise<void>} onTable
 * @returns {Promise<void>}
 */
const readAccountExport = (userId, onTable) => readTables(ACCOUNT_TABLES, userId, onTable);

/**
 * The ids and names of a wedding's files, oldest first, without their content.
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, name: string}>>}
 */
const findExportFiles = async (weddingId) => {
    const result = await db.query(`SELECT id, name FROM wedding_files WHERE wedding_id = $1 ORDER BY created_at, id;`, [
        weddingId
    ]);
    return result.rows;
};

/**
 * One file's content, read only when it is written to the archive (one at a time).
 * @param {string} id
 * @param {string} weddingId - The file must belong to this wedding.
 * @returns {Promise<Buffer|null>}
 */
const readExportFile = async (id, weddingId) => {
    const result = await db.query('SELECT data FROM wedding_files WHERE id = $1 AND wedding_id = $2;', [id, weddingId]);
    return result.rows[0]?.data ?? null;
};

export { WEDDING_TABLES, ACCOUNT_TABLES, readWeddingExport, readAccountExport, findExportFiles, readExportFile };
