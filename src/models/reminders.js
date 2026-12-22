import db from './db.js';
import {
    COUNTED_STATUS,
    PAID_ONLY_STATUS,
    REMINDER_KINDS,
    REMINDER_PAST_WEDDING_DAYS,
    REMINDER_ROLES,
    REMINDER_WEEKLY_DAY,
    REMINDER_WINDOW_DAYS
} from '../constants.js';
import { decisionPermissions, invoicePermissions } from '../middleware/wedding.js';
import { invoiceNumberLabel, summarizeInvoice } from '../utils/invoices.js';
import { findOpenInvoicesFor } from './invoices.js';
import { zoneDayOf, zoneDays } from '../utils/today.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/**
 * Installments still owed on open invoices that are overdue or fall due within the window, worked
 * out by summarizeInvoice so the email agrees with the invoice page. An invoice with no schedule
 * counts as one amount, its balance, due on its own due date.
 */
const invoiceItems = (invoices, today, days) => {
    const last = addDays(today, days);
    return invoices.flatMap((invoice) => {
        const summary = summarizeInvoice(invoice, today);
        // No schedule: the whole balance is due on the invoice's own due date (CLD-036).
        if (invoice.installments.length === 0) {
            if (summary.balance <= 0 || invoice.due_on > last) return [];
            return [
                {
                    number: invoiceNumberLabel(invoice.number),
                    currency: invoice.currency,
                    title: invoice.title,
                    label: invoice.title,
                    owed: summary.balance,
                    due_on: invoice.due_on,
                    overdue: invoice.due_on < today
                }
            ];
        }
        return summary.schedule
            .filter((item) => (item.status === 'overdue' || item.status === 'upcoming') && item.due_on <= last)
            .map((item) => ({
                number: invoiceNumberLabel(invoice.number),
                currency: invoice.currency,
                title: invoice.title,
                label: item.label,
                owed: item.owed,
                due_on: item.due_on,
                overdue: item.status === 'overdue'
            }));
    });
};

/**
 * People who may get today's summary: switched on, not yet sent today, daily (or weekly and
 * none sent since this week's REMINDER_WEEKLY_DAY), and owner, editor or client of at least one wedding. Whether
 * there is anything to report is decided per person.
 * @param {string} today - YYYY-MM-DD in APP_TIME_ZONE.
 * @returns {Promise<Array<{id: string, email: string, display_name: string, language: string, account_type: string, reminder_days: number, reminder_kinds: string[], reminder_frequency: string}>>}
 */
const findReminderCandidates = async (today) => {
    const result = await db.query(
        `SELECT u.id, u.email, u.display_name, u.language, u.account_type, u.reminder_days, u.reminder_kinds,
                u.reminder_frequency
         FROM users u
         WHERE u.reminder_emails AND NOT u.is_trial
           AND (u.reminders_sent_on IS NULL OR u.reminders_sent_on <> $1::date)
           -- Weekly: due from REMINDER_WEEKLY_DAY on, until one has gone out this week, so a failed
           -- or missed run is caught up the next day rather than next week.
           AND (u.reminder_frequency = 'daily'
                OR (EXTRACT(ISODOW FROM $1::date) >= $3::int
                    AND (u.reminders_sent_on IS NULL
                         OR u.reminders_sent_on < $1::date - (EXTRACT(ISODOW FROM $1::date)::int - $3::int))))
           AND EXISTS (SELECT 1 FROM wedding_members wm WHERE wm.user_id = u.id AND wm.role = ANY($2))
         ORDER BY u.email ASC;`,
        [today, REMINDER_ROLES, REMINDER_WEEKLY_DAY]
    );
    return result.rows;
};

/**
 * What needs attention for one person: per wedding where they are owner, editor or client,
 * booked vendors' unpaid payments and open tasks that are overdue or due within the window,
 * appointments from today to the end of the window, vendor holds that end within it or have ended
 * (vendors neither booked nor declined), and the decisions waiting on them (open ones for whoever answers, sent-back ones for whoever
 * asks, as decisionPermissions decides). Weddings that ended more than REMINDER_PAST_WEDDING_DAYS
 * ago are left out. Overdue and the window are counted from the day where each wedding is
 * (CLD-098), so a far-away wedding's task is not called overdue a few hours early or late.
 * @param {string} userId
 * @param {string} today - YYYY-MM-DD in APP_TIME_ZONE.
 * @param {{days?: number, kinds?: string[]}} [prefs] - The person's choices: days ahead (the
 *        window) and which kinds to list; kinds left out come back as empty lists.
 * @returns {Promise<Array<{id: string, name: string, payments: Array<{vendor_name: string, label: string|null, amount: number, due_date: Date, overdue: boolean}>, tasks: Array<{text: string, due_date: Date, overdue: boolean}>, decisions: Array<{title: string, status: string}>, appointments: Array<{title: string, starts_on: Date, starts_at: string|null, location: string|null}>, hotels: Array<{name: string, book_by: Date}>, invoices: Array<{number: string, currency: string, title: string, label: string, owed: number, due_on: string, overdue: boolean}>, holds: Array<{name: string, hold_until: Date, ended: boolean}>}>>}
 *   Only weddings with at least one item, by name.
 */
const findReminderDigest = async (userId, today, { days = REMINDER_WINDOW_DAYS, kinds = REMINDER_KINDS } = {}) => {
    const weddings = (
        await db.query(
            `SELECT w.id, w.name, w.planner_managed, w.time_zone, wm.role
             FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
             WHERE wm.user_id = $1 AND wm.role = ANY($2)
               AND (w.wedding_date IS NULL OR w.wedding_date >= $3::date - $4::int)
               AND w.archived_at IS NULL
             ORDER BY LOWER(w.name) ASC, w.id ASC;`,
            [userId, REMINDER_ROLES, today, REMINDER_PAST_WEDDING_DAYS]
        )
    ).rows;
    if (weddings.length === 0) return [];
    const ids = weddings.map((w) => w.id);
    const table = zoneDays(
        weddings.map((w) => w.time_zone),
        today
    );
    const dayOf = new Map(weddings.map((w) => [w.id, zoneDayOf(table, w.time_zone, today)]));
    // Each query joins every wedding to its own day as d.today.
    const daysOf = ids.map((id) => dayOf.get(id));
    const withDay = (column) =>
        `JOIN unnest($1::uuid[], $2::date[]) AS d(wedding_id, today) ON d.wedding_id = ${column}`;
    const invoiceWeddings = kinds.includes('invoices')
        ? weddings.filter((w) => invoicePermissions(w).canView).map((w) => w.id)
        : [];

    const [payments, tasks, decisions, appointments, hotels, invoices, holds] = await Promise.all([
        db.query(
            `SELECT p.wedding_id, v.name AS vendor_name, p.label, p.amount::float AS amount, p.due_date,
                    p.due_date < d.today AS overdue
             FROM vendor_payments p JOIN vendors v ON v.id = p.vendor_id AND v.wedding_id = p.wedding_id
             ${withDay('p.wedding_id')}
             WHERE p.paid_on IS NULL AND v.status = $3 AND p.due_date <= d.today + $4::int
             ORDER BY p.due_date ASC, v.name ASC;`,
            [ids, daysOf, COUNTED_STATUS, days]
        ),
        db.query(
            `SELECT t.wedding_id, t.text, t.due_date, t.due_date < d.today AS overdue
             FROM checklist_tasks t ${withDay('t.wedding_id')}
             WHERE NOT t.done AND t.due_date <= d.today + $3::int
             ORDER BY t.due_date ASC, t.text ASC;`,
            [ids, daysOf, days]
        ),
        db.query(
            `SELECT wedding_id, title, status, created_by FROM decisions
             WHERE wedding_id = ANY($1) AND status IN ('open', 'changes_requested')
             ORDER BY due_date ASC NULLS LAST, created_at ASC;`,
            [ids]
        ),
        // Only ones still to come: a missed meeting can't be helped by a reminder.
        db.query(
            `SELECT a.wedding_id, a.title, a.starts_on, to_char(a.starts_at, 'HH24:MI') AS starts_at, a.location
             FROM appointments a ${withDay('a.wedding_id')}
             WHERE a.starts_on BETWEEN d.today AND d.today + $3::int
             ORDER BY a.starts_on ASC, a.starts_at ASC NULLS LAST, a.title ASC;`,
            [ids, daysOf, days]
        ),
        // A booking deadline still to come within the window: guests can still be told.
        db.query(
            `SELECT h.wedding_id, h.name, h.book_by FROM hotel_blocks h ${withDay('h.wedding_id')}
             WHERE h.book_by BETWEEN d.today AND d.today + $3::int
             ORDER BY h.book_by ASC, h.name ASC;`,
            [ids, daysOf, days]
        ),
        invoiceWeddings.length > 0 ? findOpenInvoicesFor(invoiceWeddings) : [],
        // A vendor keeping the date free only until a day: book them or lose it (CLD-006). Listed
        // until the vendor is booked, declined or no longer on hold, like an overdue task.
        db.query(
            `SELECT v.wedding_id, v.name, v.hold_until, v.hold_until < d.today AS ended
             FROM vendors v ${withDay('v.wedding_id')}
             WHERE v.availability = 'hold' AND v.hold_until <= d.today + $3::int
               AND v.status <> ALL($4::text[])
             ORDER BY v.hold_until ASC, v.name ASC;`,
            [ids, daysOf, days, [COUNTED_STATUS, PAID_ONLY_STATUS]]
        )
    ]);

    return weddings
        .map((wedding) => {
            const { canAsk, canAnswer } = decisionPermissions(wedding);
            const mine = (rows) => rows.filter((row) => row.wedding_id === wedding.id);
            const chosen = (kind, list) => (kinds.includes(kind) ? list : []);
            return {
                id: wedding.id,
                name: wedding.name,
                payments: chosen('payments', mine(payments.rows)),
                tasks: chosen('tasks', mine(tasks.rows)),
                // In a couple's own wedding both partners can answer, but nobody is reminded to
                // answer a question they asked themselves.
                decisions: chosen('decisions', mine(decisions.rows))
                    .filter(
                        (d) =>
                            (d.status === 'open' &&
                                canAnswer &&
                                (wedding.planner_managed || d.created_by !== userId)) ||
                            (d.status === 'changes_requested' && canAsk)
                    )
                    .map(({ title, status }) => ({ title, status })),
                appointments: chosen(
                    'appointments',
                    mine(appointments.rows).map(({ wedding_id: _id, ...row }) => row)
                ),
                hotels: chosen(
                    'hotels',
                    mine(hotels.rows).map(({ wedding_id: _id, ...row }) => row)
                ),
                // Only the weddings whose invoices this person may see were loaded.
                invoices: invoiceItems(mine(invoices), dayOf.get(wedding.id), days),
                // Holds are something to act on, so they come with the tasks choice.
                holds: chosen(
                    'tasks',
                    mine(holds.rows).map(({ wedding_id: _id, ...row }) => row)
                )
            };
        })
        .filter(
            (w) =>
                w.payments.length +
                    w.tasks.length +
                    w.decisions.length +
                    w.appointments.length +
                    w.hotels.length +
                    w.invoices.length +
                    w.holds.length >
                0
        );
};

/**
 * Records that today's summary went out, so the job never sends twice on one day.
 * @param {string} userId
 * @param {string} today - YYYY-MM-DD in APP_TIME_ZONE.
 * @returns {Promise<void>}
 */
const markReminded = async (userId, today) => {
    await db.query('UPDATE users SET reminders_sent_on = $2 WHERE id = $1;', [userId, today]);
};

export { findReminderCandidates, findReminderDigest, markReminded };
