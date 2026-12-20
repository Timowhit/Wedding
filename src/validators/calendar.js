import { validateAppointment } from './appointments.js';
import { isUuid, readText } from './common.js';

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

/** What a calendar feed can hold, in the order the options list them (CLD-024). */
const FEED_KINDS = Object.freeze(['wedding', 'appointment', 'event', 'task', 'payment', 'decision', 'hotel']);

/**
 * Which entries one feed link includes, from its query string (`kinds=appointment,event` and
 * `wedding=<id>`), so a person can subscribe to several narrower feeds with one secret. Unknown
 * kinds are dropped; none left means everything. The wedding is only a filter: the feed still
 * shows only weddings its owner belongs to.
 * @param {object} [query] - req.query (or the options form's fields, where kinds may be an array)
 * @returns {{kinds: string[]|null, weddingId: string|null}} kinds null: every kind.
 */
const readFeedOptions = (query = {}) => {
    const raw = Array.isArray(query.kinds) ? query.kinds.join(',') : readText(query.kinds);
    const kinds = FEED_KINDS.filter((kind) =>
        raw
            .split(',')
            .map((part) => part.trim())
            .includes(kind)
    );
    const wedding = readText(query.wedding);
    return {
        kinds: kinds.length > 0 && kinds.length < FEED_KINDS.length ? kinds : null,
        weddingId: isUuid(wedding) ? wedding : null
    };
};

/**
 * The query string for a feed link with these options ('' for the whole calendar).
 * @param {{kinds: string[]|null, weddingId: string|null}} options - From readFeedOptions.
 * @returns {string} Starting with "?" when not empty.
 */
const feedQuery = ({ kinds, weddingId }) => {
    const params = new URLSearchParams();
    if (kinds) params.set('kinds', kinds.join(','));
    if (weddingId) params.set('wedding', weddingId);
    const text = params.toString().replaceAll('%2C', ',');
    return text ? `?${text}` : '';
};

export { CALENDAR_TOKEN_BYTES, FEED_KINDS, isCalendarToken, validateCalendarEvent, readFeedOptions, feedQuery };
