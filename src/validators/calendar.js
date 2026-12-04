import { validateAppointment } from './appointments.js';
import { readText } from './common.js';

/** Bytes of randomness in a calendar feed's link (43 base64url characters). */
const CALENDAR_TOKEN_BYTES = 32;
const CALENDAR_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const EVENT_FIELDS = ['title', 'starts_on', 'starts_at', 'ends_at', 'location', 'notes'];

/**
 * Whether text has the shape of a calendar feed token (anything else is never looked up).
 * @param {unknown} token
 * @returns {boolean}
 */
const isCalendarToken = (token) => typeof token === 'string' && CALENDAR_TOKEN.test(token);

/**
 * An event typed on the calendar: the appointment fields a calendar shows (title, date, times,
 * place, notes), and which wedding it is for. An empty wedding means a personal event.
 * @param {object} [body] - req.body
 * @param {string[]} [weddingIds] - The weddings the person may add appointments to; any other is refused.
 * @returns {{values: object, data: {title: string, startsOn: string, startsAt: string|null, endsAt: string|null, location: string|null, notes: string|null, weddingId: string|null}, errors: Array}}
 */
const validateCalendarEvent = (body = {}, weddingIds = []) => {
    const event = Object.fromEntries(EVENT_FIELDS.map((field) => [field, body[field]]));
    const { values, data, errors } = validateAppointment({ ...event, attendees: '', vendor_id: '' });
    const weddingId = readText(body.wedding_id);
    if (weddingId !== '' && !weddingIds.includes(weddingId))
        errors.push({ field: 'wedding_id', key: 'validation.choice' });
    const { title, startsOn, startsAt, endsAt, location, notes } = data;
    return {
        values: { ...Object.fromEntries(EVENT_FIELDS.map((field) => [field, values[field]])), wedding_id: weddingId },
        data: { title, startsOn, startsAt, endsAt, location, notes, weddingId: weddingId === '' ? null : weddingId },
        errors
    };
};

export { CALENDAR_TOKEN_BYTES, isCalendarToken, validateCalendarEvent };
