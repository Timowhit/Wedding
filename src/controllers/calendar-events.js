import { randomBytes } from 'node:crypto';
import {
    createCalendarEvent,
    deleteCalendarEvent,
    findCalendarEntries,
    findCalendarEvent,
    findCalendarFeedOwner,
    findEditableAppointment,
    findEditableWeddings,
    setCalendarSync,
    updateCalendarEvent
} from '../models/calendar.js';
import { createAppointment, deleteAppointment, updateAppointment } from '../models/appointments.js';
import { translate } from '../i18n/index.js';
import { appUrl } from '../utils/app-url.js';
import { buildCalendarFeed } from '../utils/ics.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { appTimeZone, todayIso, weddingTimeZone } from '../utils/today.js';
import { isUuid, readChoice, readText } from '../validators/common.js';
import {
    CALENDAR_TOKEN_BYTES,
    isCalendarToken,
    readFeedOptions,
    validateCalendarEvent
} from '../validators/calendar.js';
import { EDIT_ROLES, renderCalendar } from './calendar.js';

const SYNC_ACTIONS = ['on', 'new', 'off'];
const SYNC_FLASH = { on: 'calendar.syncOn', new: 'calendar.syncReplaced', off: 'calendar.syncOff' };
// The feed covers recent past and the next two years: what a calendar app shows in practice.
const FEED_DAYS_BEFORE = 90;
const FEED_DAYS_AFTER = 730;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MONTH_LENGTH = 7; // "YYYY-MM"

const shiftDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);

/** The calendar month an event is in, so saving it lands on that month. */
const monthOf = (day) => `/calendar?month=${day.slice(0, MONTH_LENGTH)}`;

/** A stored event or appointment as form values (nulls become empty strings). */
const formValues = (row) =>
    Object.fromEntries(
        ['title', 'starts_on', 'starts_at', 'ends_at', 'location', 'notes'].map((field) => [field, row[field] ?? ''])
    );

/** A planner whose plan ended can't change client weddings from the calendar either. */
const writeOptions = (req) => ({ plannerSideWrites: req.planAccess?.canWrite !== false });

const editableWeddingIds = async (req) =>
    (await findEditableWeddings(req.session.user.id, EDIT_ROLES, writeOptions(req))).map((w) => w.id);

/** The month to show the form again in: the typed date's month when it is a date, else the default. */
const monthForErrors = (values) =>
    /^\d{4}-\d{2}-\d{2}$/.test(values.starts_on) ? values.starts_on.slice(0, MONTH_LENGTH) : undefined;

/**
 * The activity log records a change against req.wedding. A change made from the calendar is to
 * the wedding the appointment belongs to, which need not be the one open in the header.
 */
const logAgainst = (req, weddingId) => {
    req.wedding = { ...req.wedding, id: weddingId };
};

/** POST /calendar/events: a personal event, or an appointment in one of the person's weddings. */
const processNewEvent = async (req, res) => {
    const userId = req.session.user.id;
    const { values, data, errors } = validateCalendarEvent(req.body, await editableWeddingIds(req));
    if (errors.length > 0) {
        return renderCalendar(req, res, { status: 400, month: monthForErrors(values), eventForm: { values, errors } });
    }
    if (data.weddingId) {
        const appointment = await createAppointment(data.weddingId, { ...data, attendees: null, vendorId: null });
        logAgainst(req, data.weddingId);
        setFlash(req, 'success', 'appointments.added', { title: appointment.title });
    } else {
        const event = await createCalendarEvent(userId, data);
        setFlash(req, 'success', 'calendar.eventAdded', { title: event.title });
    }
    res.redirect(monthOf(data.startsOn));
};

// storedTitle names the item in the delete confirmation even when the title field was emptied.
const renderEditEvent = (
    req,
    res,
    { status = 200, action, deleteAction, storedTitle, weddingName = null, values, errors = [] }
) =>
    res.status(status).render('edit-calendar-event', {
        title: req.t('calendar.editTitle'),
        action,
        deleteAction,
        storedTitle,
        weddingName,
        backUrl: /^\d{4}-\d{2}/.test(values.starts_on) ? monthOf(values.starts_on) : '/calendar',
        values,
        errors
    });

const ownEvent = (req) => (isUuid(req.params.id) ? findCalendarEvent(req.params.id, req.session.user.id) : null);
const ownAppointment = (req) =>
    isUuid(req.params.id)
        ? findEditableAppointment(req.params.id, req.session.user.id, EDIT_ROLES, writeOptions(req))
        : null;

/** GET /calendar/events/:id/edit: one of the person's own events. */
const showEditEvent = async (req, res, next) => {
    const event = await ownEvent(req);
    if (!event) return next();
    renderEditEvent(req, res, {
        action: `/calendar/events/${event.id}/edit`,
        deleteAction: `/calendar/events/${event.id}/delete`,
        storedTitle: event.title,
        values: formValues(event)
    });
};

/** POST /calendar/events/:id/edit */
const processEditEvent = async (req, res, next) => {
    const event = await ownEvent(req);
    if (!event) return next();
    const { values, data, errors } = validateCalendarEvent({ ...req.body, wedding_id: '' });
    if (errors.length > 0) {
        return renderEditEvent(req, res, {
            status: 400,
            action: `/calendar/events/${event.id}/edit`,
            deleteAction: `/calendar/events/${event.id}/delete`,
            storedTitle: event.title,
            values,
            errors
        });
    }
    const saved = await updateCalendarEvent(event.id, req.session.user.id, data);
    if (!saved) return next();
    setFlash(req, 'success', 'calendar.eventSaved', { title: saved.title });
    res.redirect(monthOf(data.startsOn));
};

/** POST /calendar/events/:id/delete */
const processDeleteEvent = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteCalendarEvent(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'calendar.eventDeleted');
    res.redirect(backTo(req, '/calendar'));
};

/** GET /calendar/appointments/:id/edit: an appointment of a wedding the person can edit. */
const showEditCalendarAppointment = async (req, res, next) => {
    const appointment = await ownAppointment(req);
    if (!appointment) return next();
    renderEditEvent(req, res, {
        action: `/calendar/appointments/${appointment.id}/edit`,
        deleteAction: `/calendar/appointments/${appointment.id}/delete`,
        storedTitle: appointment.title,
        weddingName: appointment.wedding_name,
        values: formValues(appointment)
    });
};

/** POST /calendar/appointments/:id/edit: keeps what this form doesn't show (attendees, vendor). */
const processEditCalendarAppointment = async (req, res, next) => {
    const appointment = await ownAppointment(req);
    if (!appointment) return next();
    const { values, data, errors } = validateCalendarEvent({ ...req.body, wedding_id: '' });
    if (errors.length > 0) {
        return renderEditEvent(req, res, {
            status: 400,
            action: `/calendar/appointments/${appointment.id}/edit`,
            deleteAction: `/calendar/appointments/${appointment.id}/delete`,
            storedTitle: appointment.title,
            weddingName: appointment.wedding_name,
            values,
            errors
        });
    }
    const saved = await updateAppointment(appointment.id, appointment.wedding_id, {
        ...data,
        attendees: appointment.attendees,
        vendorId: appointment.vendor_id
    });
    if (!saved) return next();
    logAgainst(req, appointment.wedding_id);
    setFlash(req, 'success', 'appointments.saved', { title: saved.title });
    res.redirect(monthOf(data.startsOn));
};

/** POST /calendar/appointments/:id/delete */
const processDeleteCalendarAppointment = async (req, res, next) => {
    const appointment = await ownAppointment(req);
    const name = appointment ? await deleteAppointment(appointment.id, appointment.wedding_id) : null;
    if (name === null) return next();
    logAgainst(req, appointment.wedding_id);
    setFlash(req, 'success', 'appointments.removed', { name });
    res.redirect(backTo(req, '/calendar'));
};

/** POST /calendar/sync: turns the calendar feed on, gives it a new link, or turns it off (keeping its link). */
const processCalendarSync = async (req, res, next) => {
    const action = readChoice(readText(req.body?.action), SYNC_ACTIONS);
    if (!action) return next();
    await setCalendarSync(req.session.user.id, action, randomBytes(CALENDAR_TOKEN_BYTES).toString('base64url'));
    setFlash(req, 'success', SYNC_FLASH[action]);
    res.redirect('/calendar');
};

/** One calendar entry as a feed event, titled in the person's language. */
const toFeedEvent = (entry, lang, baseUrl) => {
    const t = (key, vars) => translate(lang, key, vars);
    let title = entry.title;
    if (entry.kind === 'wedding') title = t('calendar.feedWeddingDay', { name: entry.wedding_name });
    else if (entry.kind !== 'event') {
        title = t('calendar.feedEntry', {
            kind: t(`calendar.kind.${entry.kind}`),
            title: entry.title,
            wedding: entry.wedding_name
        });
    }
    return {
        uid: `${entry.kind}-${entry.id}`,
        title,
        starts_on: entry.day,
        starts_at: entry.time,
        ends_at: entry.end_time,
        location: entry.location,
        url: `${baseUrl}${monthOf(entry.day)}`,
        // SEQUENCE and LAST-MODIFIED, so strict calendar apps replace their copy after an edit.
        created_at: entry.created_at,
        updated_at: entry.updated_at,
        // A wedding's appointments are at its own wall-clock times (CLD-082); personal events use the app's zone.
        timeZone: entry.wedding_id ? weddingTimeZone(entry) : appTimeZone()
    };
};

/**
 * GET /calendar/feed/:token.ics (public: the token is the key): the person's calendar for
 * calendar apps. Titles, dates, times and places only; notes and amounts stay in the app.
 * `?kinds=` and `?wedding=` narrow it (readFeedOptions, CLD-024): one wedding's feed, or only
 * appointments; a wedding the owner does not belong to gives an empty feed.
 */
const showCalendarFeed = async (req, res, next) => {
    const owner = isCalendarToken(req.params.token) ? await findCalendarFeedOwner(req.params.token) : null;
    if (!owner) return next();
    const today = todayIso();
    const { kinds, weddingId } = readFeedOptions(req.query);
    const found = await findCalendarEntries(
        owner.id,
        shiftDay(today, -FEED_DAYS_BEFORE),
        shiftDay(today, FEED_DAYS_AFTER),
        { weddingId }
    );
    const entries = kinds ? found.filter((entry) => kinds.includes(entry.kind)) : found;
    const baseUrl = appUrl(req);
    res.set({
        'Content-Type': 'text/calendar; charset=utf-8',
        'Cache-Control': 'private, no-store',
        'X-Robots-Tag': 'noindex, nofollow'
    });
    res.send(
        buildCalendarFeed(
            entries.map((entry) => toFeedEvent(entry, owner.language, baseUrl)),
            { name: translate(owner.language, 'calendar.feedName'), timeZone: appTimeZone() }
        )
    );
};

export {
    processNewEvent,
    showEditEvent,
    processEditEvent,
    processDeleteEvent,
    showEditCalendarAppointment,
    processEditCalendarAppointment,
    processDeleteCalendarAppointment,
    processCalendarSync,
    showCalendarFeed
};
