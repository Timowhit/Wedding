import { ROLE_RANK } from '../middleware/wedding.js';
import { findCalendarEntries, findCalendarToken, findEditableWeddings, searchWeddings } from '../models/calendar.js';
import { appUrl } from '../utils/app-url.js';
import { monthGrid, readMonth, shiftMonth } from '../utils/calendar.js';
import { todayIso } from '../utils/today.js';
import { isUuid, readText } from '../validators/common.js';
import { FEED_KINDS, feedQuery, readFeedOptions } from '../validators/calendar.js';

// Where each kind of entry opens, inside its wedding.
const ENTRY_PAGES = Object.freeze({
    wedding: '/',
    task: '/checklist',
    payment: '/vendors',
    decision: '/decisions',
    guest: '/guests',
    vendor: '/vendors',
    schedule: '/schedule',
    appointment: '/appointments',
    hotel: '/hotels'
});
const SEARCH_KINDS = Object.freeze(['guest', 'vendor', 'task', 'decision', 'schedule', 'appointment']);
const SEARCH_MIN = 2;
const SEARCH_MAX = 100;
const RESULTS_PER_KIND = 20;
// 2024-01-01 was a Monday: used to name the weekdays in the page's language.
const A_MONDAY = Date.UTC(2024, 0, 1);
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const weekdayNames = (lang) =>
    Array.from({ length: 7 }, (_, i) =>
        new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(new Date(A_MONDAY + i * MS_PER_DAY))
    );

const monthName = (month, lang) =>
    new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
        new Date(`${month}-01T00:00:00Z`)
    );

/** Roles that may add, change and delete a wedding's appointments (as on its Appointments page). */
const EDIT_ROLES = Object.freeze(Object.keys(ROLE_RANK).filter((role) => ROLE_RANK[role] >= ROLE_RANK.editor));

const EMPTY_EVENT = Object.freeze({
    title: '',
    starts_on: '',
    starts_at: '',
    ends_at: '',
    location: '',
    notes: '',
    wedding_id: ''
});

/**
 * The calendar link a person subscribes to, as https (to copy) and webcal (to open a calendar app),
 * narrowed by the options form (`feed_kinds`, `feed_wedding` in the page's query, CLD-024).
 */
const feedLinks = (req, token) => {
    if (!token) return null;
    const options = readFeedOptions({ kinds: req.query.feed_kinds, wedding: req.query.feed_wedding });
    const https = `${appUrl(req)}/calendar/feed/${token}.ics${feedQuery(options)}`;
    return { https, webcal: https.replace(/^https?:/, 'webcal:'), options };
};

/**
 * Renders /calendar for a month: the grid, the agenda (with edit controls where allowed), the
 * "Add event" form and calendar sync.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{status?: number, month?: string, eventForm?: {values: object, errors: Array}}} [options]
 */
const renderCalendar = async (req, res, { status = 200, month: shownMonth, eventForm } = {}) => {
    const today = todayIso();
    const month = shownMonth ?? readMonth(req.query.month, today);
    const weddingFilter = isUuid(req.query.wedding) ? req.query.wedding : null;
    const grid = monthGrid(month);
    const userId = req.session.user.id;
    const [entries, editableWeddings, token] = await Promise.all([
        findCalendarEntries(userId, grid.from, grid.to, {
            weddingId: weddingFilter,
            editRoles: EDIT_ROLES,
            plannerSideWrites: req.planAccess?.canWrite !== false
        }),
        findEditableWeddings(userId, EDIT_ROLES, { plannerSideWrites: req.planAccess?.canWrite !== false }),
        findCalendarToken(userId)
    ]);
    const byDay = new Map();
    for (const entry of entries) {
        if (!byDay.has(entry.day)) byDay.set(entry.day, []);
        byDay.get(entry.day).push({ ...entry, page: ENTRY_PAGES[entry.kind] });
    }
    res.status(status).render('calendar', {
        title: req.t('calendar.title'),
        month,
        monthLabel: monthName(month, res.locals.lang),
        weekdays: weekdayNames(res.locals.lang),
        weeks: grid.weeks,
        days: [...byDay.entries()].map(([day, list]) => ({ day, entries: list })),
        counts: Object.fromEntries([...byDay.entries()].map(([day, list]) => [day, list.length])),
        today,
        previous: shiftMonth(month, -1),
        next: shiftMonth(month, 1),
        weddingFilter,
        editableWeddings,
        eventForm: eventForm ?? { values: EMPTY_EVENT, errors: [] },
        feed: feedLinks(req, token),
        feedKinds: FEED_KINDS,
        // Vendors see no calendar of a wedding, so their memberships are not offered.
        feedWeddings: (res.locals.weddings ?? []).filter((wedding) => wedding.role !== 'vendor')
    });
};

/** GET /calendar: a month of dated entries across the person's weddings, and their own events. */
const showCalendar = (req, res) => renderCalendar(req, res);

/** GET /search?q=: guests, vendors, tasks, decisions and event-day items across the person's weddings. */
const showSearch = async (req, res) => {
    const query = readText(req.query.q).slice(0, SEARCH_MAX);
    const tooShort = query.length > 0 && query.length < SEARCH_MIN;
    const results =
        query.length >= SEARCH_MIN ? await searchWeddings(req.session.user.id, query, RESULTS_PER_KIND) : [];
    res.render('search', {
        title: req.t('search.title'),
        query,
        tooShort,
        minLength: SEARCH_MIN,
        groups: SEARCH_KINDS.map((kind) => ({
            kind,
            page: ENTRY_PAGES[kind],
            results: results.filter((result) => result.kind === kind)
        })).filter((group) => group.results.length > 0),
        total: results.length
    });
};

export { showCalendar, showSearch, renderCalendar, EDIT_ROLES, EMPTY_EVENT };
