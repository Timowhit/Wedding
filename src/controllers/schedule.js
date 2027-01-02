import { DAY_OF_CHANGE_KEYS, DAY_OF_CHANGES_HOURS, DAY_OF_CHANGES_LIMIT, SCHEDULE_PHASES } from '../constants.js';
import { loadEmergencyCard } from './emergency.js';
import { findRecentActivity } from '../models/activity.js';
import { findVendors } from '../models/vendors.js';
import { findRooms } from '../models/layout.js';
import {
    clearDone,
    createScheduleItem,
    deleteScheduleItem,
    findScheduleItem,
    findScheduleItems,
    setItemDone,
    setVendorConfirmed,
    updateScheduleItem
} from '../models/schedule.js';
import { findTemplates } from '../models/templates.js';
import { setFlash } from '../utils/flash.js';
import { groupByPhase } from '../utils/schedule-phases.js';
import { timeOfDay, weddingTimeZone, weddingToday } from '../utils/today.js';
import { isUuid, readText } from '../validators/common.js';
import { readTapTime, validateScheduleItem } from '../validators/schedule.js';

const EMPTY_ITEM = {
    phase: 'event',
    starts_at: '',
    ends_at: '',
    title: '',
    location: '',
    vendor_id: '',
    contact: '',
    notes: '',
    contingency: ''
};

/** Turns a schedule row into form values (nulls become empty strings). */
const toFormValues = (item) => Object.fromEntries(Object.keys(EMPTY_ITEM).map((field) => [field, item[field] ?? '']));

const renderSchedule = async (req, res, { status = 200, itemForm, templateForm } = {}) => {
    const [items, vendors, templates, rooms, card] = await Promise.all([
        findScheduleItems(req.wedding.id),
        findVendors(req.wedding.id),
        findTemplates(req.session.user.id, 'schedule'),
        findRooms(req.wedding.id),
        loadEmergencyCard(req)
    ]);
    const print = req.query.print === '1';
    // The printable version is black and white unless colour is asked for, on a white page.
    const colour = print && req.query.color === '1';
    res.status(status).render('schedule', {
        title: req.t('schedule.title'),
        bodyClass: print ? `print-view${colour ? '' : ' print-mono'}` : '',
        forceLightMode: print,
        print,
        colour,
        items,
        phases: groupByPhase(items),
        ...card,
        // "Save for offline" saves /layout; the other rooms are listed so they are saved too.
        offlineRooms: rooms.slice(1).map((room) => `/layout?room=${room.id}`),
        vendors,
        phaseOptions: SCHEDULE_PHASES,
        itemForm: itemForm ?? { values: EMPTY_ITEM, errors: [] },
        templates,
        templateForm: templateForm ?? { values: { name: '' }, errors: [] }
    });
};

const renderEditItem = async (req, res, { status = 200, id, values, errors = [] }) =>
    res.status(status).render('edit-schedule-item', {
        title: req.t('schedule.editTitle'),
        formAction: `/schedule/${id}/edit`,
        vendors: await findVendors(req.wedding.id),
        phaseOptions: SCHEDULE_PHASES,
        values,
        errors
    });

/** Validates against this wedding's own vendors, so a forged vendor id is refused. */
const validateForWedding = async (req) => {
    const vendors = await findVendors(req.wedding.id);
    return validateScheduleItem(
        req.body,
        vendors.map((vendor) => vendor.id)
    );
};

const showSchedule = (req, res) => renderSchedule(req, res);

const processNewItem = async (req, res) => {
    const { values, data, errors } = await validateForWedding(req);
    if (errors.length > 0) return renderSchedule(req, res, { status: 400, itemForm: { values, errors } });

    const item = await createScheduleItem(req.wedding.id, data);
    setFlash(req, 'success', 'schedule.added', { title: item.title });
    res.redirect('/schedule');
};

const showEditItem = async (req, res, next) => {
    const item = isUuid(req.params.id) ? await findScheduleItem(req.params.id, req.wedding.id) : null;
    if (!item) return next();
    renderEditItem(req, res, { id: item.id, values: toFormValues(item) });
};

const processEditItem = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const { values, data, errors } = await validateForWedding(req);
    if (errors.length > 0) return renderEditItem(req, res, { status: 400, id: req.params.id, values, errors });

    const updated = await updateScheduleItem(req.params.id, req.wedding.id, data);
    if (!updated) return next();
    setFlash(req, 'success', 'schedule.saved', { title: updated.title });
    res.redirect('/schedule');
};

const processDeleteItem = async (req, res, next) => {
    const removed = isUuid(req.params.id) ? await deleteScheduleItem(req.params.id, req.wedding.id) : null;
    if (!removed) return next();
    // Named, so the activity log and day-of mode's last-minute changes say what was removed.
    setFlash(req, 'success', 'schedule.removedNamed', { title: removed.title });
    res.redirect('/schedule');
};

/** Marks a day-of page as just changed; public/sw.js never serves or stores it from the cache. */
const DAY_OF_FRESH = 'updated=1';

/** GET /schedule/day: the schedule as a big-button checklist for the day itself. */
const showDayOf = async (req, res, { status = 200, resetErrors = [] } = {}) => {
    // Vendors cannot read the activity log, so they don't get its last-minute changes either.
    const { isVendor } = res.locals;
    const zone = weddingTimeZone(req.wedding);
    const [items, card, changes] = await Promise.all([
        findScheduleItems(req.wedding.id),
        loadEmergencyCard(req),
        isVendor
            ? []
            : findRecentActivity(req.wedding.id, {
                  keys: DAY_OF_CHANGE_KEYS,
                  hours: DAY_OF_CHANGES_HOURS,
                  limit: DAY_OF_CHANGES_LIMIT,
                  timeZone: zone
              })
    ]);
    const next = items.find((item) => !item.done_at) ?? null;
    res.status(status).render('day-of', {
        resetErrors,
        title: req.t('dayof.title'),
        // The page's own offline status says the same, with what still works.
        hideOfflineBanner: true,
        items,
        // "Tapped at 7:42 PM": the time a tick was made, in the wedding's zone like the schedule.
        tappedTimes: Object.fromEntries(
            items.filter((item) => item.done_at).map((item) => [item.id, timeOfDay(item.done_at, zone)])
        ),
        phases: groupByPhase(items),
        changes,
        today: weddingToday(req.wedding),
        ...card,
        nextId: next?.id ?? null,
        doneCount: items.filter((item) => item.done_at).length
    });
};

/**
 * POST /schedule/:id/done: ticked off (done=1) or back on; lands on what now comes next. A tick
 * sent late from offline says when it was tapped (tapped_at), which becomes its time.
 */
const processItemDone = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const done = req.body?.done === '1';
    const tappedAt = done ? readTapTime(req.body?.tapped_at, Date.now()) : null;
    const item = await setItemDone(req.params.id, req.wedding.id, done, tappedAt);
    if (!item) return next();
    setFlash(req, 'success', done ? 'dayof.markedDone' : 'dayof.markedUndone', { title: item.title });
    // "updated" keeps the offline worker from answering with the copy saved before this tick.
    const page = `/schedule/day?${DAY_OF_FRESH}`;
    if (!done) return res.redirect(`${page}#item-${item.id}`);
    const upcoming = (await findScheduleItems(req.wedding.id)).find((row) => !row.done_at);
    res.redirect(upcoming ? `${page}#item-${upcoming.id}` : page);
};

/**
 * POST /schedule/:id/confirm (vendor members): confirms one of their own times (confirmed=1), or
 * takes it back. The form carries the time they saw.
 */
const processVendorConfirm = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const confirmed = req.body?.confirmed === '1';
    const outcome = await setVendorConfirmed(req.params.id, req.wedding.id, req.wedding.vendor_id, {
        confirmed,
        startsAt: readText(req.body?.starts_at),
        endsAt: readText(req.body?.ends_at)
    });
    if (!outcome) return next();
    if (outcome === 'changed') setFlash(req, 'error', 'schedule.confirmChanged');
    else
        setFlash(req, 'success', confirmed ? 'schedule.vendorConfirmed' : 'schedule.vendorUnconfirmed', {
            title: outcome.title
        });
    res.redirect(readText(req.body?.return_to) === '/schedule' ? '/schedule' : '/');
};

/** POST /schedule/day/reset: clears every tick, e.g. after the rehearsal. */
const processResetDone = async (req, res) => {
    if (req.body?.confirm !== '1')
        return showDayOf(req, res, {
            status: 400,
            resetErrors: [{ field: 'confirm', key: 'dayof.resetNeedsConfirm' }]
        });
    await clearDone(req.wedding.id);
    setFlash(req, 'success', 'dayof.cleared');
    res.redirect('/schedule/day');
};

export {
    showDayOf,
    processItemDone,
    processVendorConfirm,
    processResetDone,
    renderSchedule,
    showSchedule,
    processNewItem,
    showEditItem,
    processEditItem,
    processDeleteItem
};
