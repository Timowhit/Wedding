import { SCHEDULE_PHASES } from '../constants.js';
import { checkText, collectErrors, endsTooLate, readText } from './common.js';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

// Day-of ticks kept offline are dropped by the device after two days (public/js/tick-queue.js), so
// an older tap time can only come from a wrong device clock.
const TAP_TIME_MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;
const EPOCH_MS_PATTERN = /^\d{1,15}$/;

const LIMITS = Object.freeze({ title: 200, location: 200, contact: 200, notes: 2000, contingency: 2000 });

/**
 * One event-day schedule item.
 * @param {object} [body] - req.body
 * @param {string[]} vendorIds - Ids of this wedding's vendors; any other vendor id is refused.
 * @returns {{values: object, data: {phase: string, startsAt: string, endsAt: string|null, title: string, location: string|null, vendorId: string|null, contact: string|null, notes: string|null, contingency: string|null}, errors: Array}}
 */
const validateScheduleItem = (body = {}, vendorIds = []) => {
    const values = Object.fromEntries(
        ['phase', 'starts_at', 'ends_at', 'title', 'location', 'vendor_id', 'contact', 'notes', 'contingency'].map(
            (field) => [field, readText(body[field])]
        )
    );
    const { errors, fail } = collectErrors();

    // A form from before setup and teardown existed sends no phase: it is the event itself.
    if (values.phase.length === 0) values.phase = 'event';
    else if (!SCHEDULE_PHASES.includes(values.phase)) fail('phase', 'validation.choice');

    if (values.starts_at.length === 0) fail('starts_at', 'validation.required');
    else if (!TIME_PATTERN.test(values.starts_at)) fail('starts_at', 'validation.time');
    if (values.ends_at.length > 0) {
        if (!TIME_PATTERN.test(values.ends_at)) fail('ends_at', 'validation.time');
        // An earlier end time ends the next day (a party until 1 AM), unless that makes the item
        // implausibly long: 6 PM to 5 PM is a typo, not a 23-hour item.
        else if (TIME_PATTERN.test(values.starts_at) && endsTooLate(values.starts_at, values.ends_at))
            fail('ends_at', 'schedule.endTooLate');
    }
    checkText(fail, 'title', values.title, { required: true, max: LIMITS.title });
    for (const field of ['location', 'contact', 'notes', 'contingency'])
        checkText(fail, field, values[field], { max: LIMITS[field] });
    if (values.vendor_id.length > 0 && !vendorIds.includes(values.vendor_id)) fail('vendor_id', 'validation.choice');

    const orNull = (text) => (text.length === 0 ? null : text);
    return {
        values,
        data: {
            phase: values.phase,
            startsAt: values.starts_at,
            endsAt: orNull(values.ends_at),
            title: values.title,
            location: orNull(values.location),
            vendorId: orNull(values.vendor_id),
            contact: orNull(values.contact),
            notes: orNull(values.notes),
            contingency: orNull(values.contingency)
        },
        errors
    };
};

/**
 * When a day-of tick was tapped, as the device sent it (milliseconds since 1970, CLD-053). A tick
 * kept offline is sent later, and the time it was done is the tap, not the send. Within limits:
 * never later than now (a device clock running fast is cut back to now) and no more than two
 * days old; anything else, or nothing (a form sent without JavaScript), means "now".
 * @param {unknown} value - req.body.tapped_at
 * @param {number} now - Date.now()
 * @returns {Date|null} The tap time, or null to use the time it arrives.
 */
const readTapTime = (value, now) => {
    const text = readText(value);
    if (!EPOCH_MS_PATTERN.test(text)) return null;
    const at = Number(text);
    if (now - at > TAP_TIME_MAX_AGE_MS) return null;
    return new Date(Math.min(at, now));
};

export { validateScheduleItem, readTapTime };
