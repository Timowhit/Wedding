import db, { withTransaction } from './db.js';
import { claimFoundingNumber } from './founding.js';
import { findCommittedByWedding } from './payments.js';
import { createWedding, findMemberZoneDays, weddingDaySql } from './weddings.js';
import { todayIso } from '../utils/today.js';

// The day it is where each wedding is (CLD-098); the overview passes the zones as $5 and $6.
const OVERVIEW_DAY = weddingDaySql('w.id', '$5', '$6', '$4');

/** Weddings a planner sees on the dashboard: every wedding they belong to. */
const WHEN_FILTERS = Object.freeze({
    upcoming: `(w.wedding_date IS NULL OR w.wedding_date >= ${OVERVIEW_DAY}) AND w.archived_at IS NULL`,
    past: `w.wedding_date < ${OVERVIEW_DAY} AND w.archived_at IS NULL`,
    archived: 'w.archived_at IS NOT NULL',
    all: 'TRUE'
});
const DEADLINES_PER_WEDDING = 3;

/** Escapes LIKE wildcards so a search for "50%" matches the text "50%". */
const likePattern = (text) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/**
 * The planner dashboard: one row per wedding with what needs attention.
 * @param {string} userId
 * @param {{q?: string, when?: 'upcoming'|'past'|'all'}} [filters] - Already validated.
 * @param {string} [today] - YYYY-MM-DD in the app's time zone (see todayIso); each wedding's
 *        overdue items, upcoming/past and next appointment use the day where it is (weddingDaySql).
 * @returns {Promise<Array<{id: string, name: string, wedding_date: Date|null, time_zone: string|null, role: string, open_decisions: number, changes_requested: number, overdue_tasks: number, committed: number, budget_limit: number, guests_total: number, guests_confirmed: number, deadlines: Array<{kind: 'task'|'decision', title: string, due_date: Date, overdue: boolean}>, next_appointment: {title: string, starts_on: string, starts_at: string|null}|null}>>}
 */
const findPlannerOverview = async (userId, { q = '', when = 'upcoming' } = {}, today = todayIso()) => {
    const whenSql = WHEN_FILTERS[when] ?? WHEN_FILTERS.upcoming;
    const { zones, days } = await findMemberZoneDays(userId, today);
    const weddings = await db.query(
        `SELECT w.id, w.name, w.wedding_date, w.time_zone, wm.role,
                (SELECT COUNT(*) FROM decisions d WHERE d.wedding_id = w.id AND d.status = 'open')::int AS open_decisions,
                (SELECT COUNT(*) FROM decisions d WHERE d.wedding_id = w.id AND d.status = 'changes_requested')::int
                    AS changes_requested,
                (SELECT COUNT(*) FROM checklist_tasks t
                  WHERE t.wedding_id = w.id AND NOT t.done AND t.due_date < ${OVERVIEW_DAY})::int AS overdue_tasks,
                (SELECT COALESCE(MAX(total), 0) FROM budget_limits l WHERE l.wedding_id = w.id)::float AS budget_limit,
                (SELECT COUNT(*) FROM guests g WHERE g.wedding_id = w.id)::int AS guests_total,
                (SELECT COUNT(*) FROM guests g WHERE g.wedding_id = w.id AND g.rsvp = 'Confirmed')::int AS guests_confirmed
         FROM weddings w
         JOIN wedding_members wm ON wm.wedding_id = w.id AND wm.user_id = $1 AND wm.role <> 'vendor'
         WHERE ${whenSql} AND ($2 = '' OR w.name ILIKE $3)
         ORDER BY w.wedding_date ASC NULLS LAST, LOWER(w.name) ASC, w.id ASC;`,
        [userId, q, likePattern(q), today, zones, days]
    );
    if (weddings.rows.length === 0) return [];

    // The next few dated items per wedding, tasks and decisions together, soonest first.
    const deadlines = await db.query(
        `SELECT wedding_id, kind, title, due_date, due_date < ${weddingDaySql('wedding_id', '$4', '$5', '$3')} AS overdue
         FROM (
             SELECT x.*, ROW_NUMBER() OVER (PARTITION BY x.wedding_id ORDER BY x.due_date, x.title) AS position
             FROM (
                 SELECT wedding_id, 'task' AS kind, text AS title, due_date
                 FROM checklist_tasks WHERE NOT done AND due_date IS NOT NULL AND wedding_id = ANY($1)
                 UNION ALL
                 SELECT wedding_id, 'decision' AS kind, title, due_date
                 FROM decisions WHERE status <> 'approved' AND due_date IS NOT NULL AND wedding_id = ANY($1)
             ) x
         ) ranked
         WHERE position <= $2
         ORDER BY due_date, title;`,
        [weddings.rows.map((w) => w.id), DEADLINES_PER_WEDDING, today, zones, days]
    );
    // Each wedding's next appointment from today, in the order the appointments page lists them.
    const appointments = await db.query(
        `SELECT DISTINCT ON (wedding_id) wedding_id, title, to_char(starts_on, 'YYYY-MM-DD') AS starts_on,
                to_char(starts_at, 'HH24:MI') AS starts_at
         FROM appointments
         WHERE wedding_id = ANY($1) AND starts_on >= ${weddingDaySql('wedding_id', '$3', '$4', '$2')}
         ORDER BY wedding_id, starts_on, starts_at NULLS LAST, created_at, id;`,
        [weddings.rows.map((w) => w.id), today, zones, days]
    );
    const nextAppointment = new Map(appointments.rows.map(({ wedding_id: id, ...next }) => [id, next]));
    const committed = await findCommittedByWedding(weddings.rows.map((w) => w.id));
    return weddings.rows.map((wedding) => ({
        ...wedding,
        committed: committed.get(wedding.id) ?? 0,
        deadlines: deadlines.rows.filter((d) => d.wedding_id === wedding.id),
        next_appointment: nextAppointment.get(wedding.id) ?? null
    }));
};

/**
 * Totals across all of a planner's weddings, for the top of the dashboard. Decisions count only
 * those waiting on couples, like the per-wedding cards; sent-back ones are shown on each card.
 * @param {string} userId
 * @param {string} [today] - YYYY-MM-DD in the app's time zone (see todayIso). "This month" is the
 *        app's; a task is overdue by the day where its wedding is (weddingDaySql). hasWeddings
 *        also counts past and archived weddings.
 * @returns {Promise<{hasWeddings: boolean, weddingsThisMonth: number, openDecisions: number, overdueTasks: number}>}
 */
const findPlannerWorkload = async (userId, today = todayIso()) => {
    const { zones, days } = await findMemberZoneDays(userId, today);
    const result = await db.query(
        `WITH mine AS (SELECT wm.wedding_id FROM wedding_members wm JOIN weddings aw ON aw.id = wm.wedding_id
                       WHERE wm.user_id = $1 AND wm.role <> 'vendor' AND aw.archived_at IS NULL)
         SELECT
           EXISTS (SELECT 1 FROM wedding_members wm WHERE wm.user_id = $1 AND wm.role <> 'vendor') AS has_weddings,
           (SELECT COUNT(*) FROM weddings w JOIN mine ON mine.wedding_id = w.id
             WHERE date_trunc('month', w.wedding_date) = date_trunc('month', $2::date))::int AS weddings_this_month,
           (SELECT COUNT(*) FROM decisions d JOIN mine ON mine.wedding_id = d.wedding_id
             WHERE d.status = 'open')::int AS open_decisions,
           (SELECT COUNT(*) FROM checklist_tasks t JOIN mine ON mine.wedding_id = t.wedding_id
             WHERE NOT t.done AND t.due_date < ${weddingDaySql('t.wedding_id', '$3', '$4', '$2')})::int AS overdue_tasks;`,
        [userId, today, zones, days]
    );
    const row = result.rows[0];
    return {
        hasWeddings: row.has_weddings,
        weddingsThisMonth: row.weddings_this_month,
        openDecisions: row.open_decisions,
        overdueTasks: row.overdue_tasks
    };
};

/**
 * How far a planner is with setting up the app, for the setup list on their home (REQ-101).
 * @param {string} userId
 * @returns {Promise<{hidden: boolean, inquiryForm: boolean, automations: boolean}>} hidden: they
 *   hid the list; inquiryForm: their public inquiry form is on; automations: they have a rule.
 */
const findPlannerSetup = async (userId) => {
    const result = await db.query(
        `SELECT setup_hidden_at IS NOT NULL AS hidden, inquiry_on AS "inquiryForm",
                EXISTS (SELECT 1 FROM automations a WHERE a.user_id = users.id) AS automations
         FROM users WHERE id = $1;`,
        [userId]
    );
    return result.rows[0] ?? { hidden: true, inquiryForm: false, automations: false };
};

/**
 * Hides the setup list on a planner's home for good.
 * @param {string} userId
 * @returns {Promise<void>}
 */
const hidePlannerSetup = async (userId) => {
    await db.query('UPDATE users SET setup_hidden_at = COALESCE(setup_hidden_at, NOW()) WHERE id = $1;', [userId]);
};

// The weddings a planner works on now: every membership except as a vendor, archived ones left out.
const CURRENT_WEDDINGS = `SELECT wm.wedding_id FROM wedding_members wm JOIN weddings cw ON cw.id = wm.wedding_id
                          WHERE wm.user_id = $1 AND wm.role <> 'vendor' AND cw.archived_at IS NULL`;

/**
 * A planner's current weddings (non-vendor, not archived) with their dates, soonest first and
 * undated last, for the business view's month drill-down.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string, wedding_date: string|null}>>}
 */
const findCurrentWeddingDates = async (userId) => {
    const result = await db.query(
        `SELECT w.id, w.name, to_char(w.wedding_date, 'YYYY-MM-DD') AS wedding_date
         FROM weddings w WHERE w.id IN (${CURRENT_WEDDINGS})
         ORDER BY w.wedding_date ASC NULLS LAST, LOWER(w.name) ASC, w.id ASC;`,
        [userId]
    );
    return result.rows;
};

/**
 * What can put each of a planner's current weddings at risk, counted per wedding: overdue tasks,
 * decisions still waiting after their due date, and the budget limit with what is committed
 * against it (findCommittedByWedding). Overdue vendor payments and client installments come from
 * models/payments.js and the invoices, and the rules that turn these into reasons from
 * utils/business.js.
 * @param {string} userId
 * @param {string} [today] - YYYY-MM-DD in the app's time zone (see todayIso); each wedding is
 *        counted by the day where it is, returned as `today` (weddingDaySql).
 * @returns {Promise<Array<{id: string, name: string, wedding_date: string|null, today: string, overdue_tasks: number, overdue_decisions: number, budget_limit: number, committed: number}>>}
 */
const findWeddingRiskCounts = async (userId, today = todayIso()) => {
    const { zones, days } = await findMemberZoneDays(userId, today);
    const day = weddingDaySql('w.id', '$3', '$4', '$2');
    const weddings = await db.query(
        `SELECT w.id, w.name, to_char(w.wedding_date, 'YYYY-MM-DD') AS wedding_date,
                to_char(${day}, 'YYYY-MM-DD') AS today,
                (SELECT COUNT(*) FROM checklist_tasks t
                  WHERE t.wedding_id = w.id AND NOT t.done AND t.due_date < ${day})::int AS overdue_tasks,
                (SELECT COUNT(*) FROM decisions d
                  WHERE d.wedding_id = w.id AND d.status <> 'approved' AND d.due_date < ${day})::int
                    AS overdue_decisions,
                (SELECT COALESCE(MAX(total), 0) FROM budget_limits l WHERE l.wedding_id = w.id)::float AS budget_limit
         FROM weddings w
         WHERE w.id IN (${CURRENT_WEDDINGS})
         ORDER BY w.wedding_date ASC NULLS LAST, LOWER(w.name) ASC, w.id ASC;`,
        [userId, today, zones, days]
    );
    const committed = await findCommittedByWedding(weddings.rows.map((w) => w.id));
    return weddings.rows.map((wedding) => ({ ...wedding, committed: committed.get(wedding.id) ?? 0 }));
};

/**
 * A planner adds a client wedding. In one transaction: the wedding is created with the planner
 * as owner, marked as a planner wedding, and the planner's founding number is claimed if this is
 * their first planner wedding and spots remain.
 * @param {string} plannerId
 * @param {{name: string, weddingDate: string|null, timeZone?: string|null}} values - Already validated.
 * @param {import('pg').PoolClient} [client] - Join an existing transaction (booking a lead) instead of starting one.
 * @returns {Promise<{wedding: {id: string, name: string}, foundingNumber: number|null}>}
 */
const createClientWedding = async (plannerId, { name, weddingDate, timeZone = null }, client) => {
    const create = async (tx) => {
        const wedding = await createWedding(plannerId, { name, weddingDate, timeZone }, tx);
        await tx.query('UPDATE weddings SET planner_managed = TRUE WHERE id = $1;', [wedding.id]);
        const foundingNumber = await claimFoundingNumber(tx, plannerId);
        return { wedding, foundingNumber };
    };
    return client ? create(client) : withTransaction(create);
};

export {
    findPlannerSetup,
    hidePlannerSetup,
    findPlannerOverview,
    findPlannerWorkload,
    findCurrentWeddingDates,
    findWeddingRiskCounts,
    createClientWedding
};
