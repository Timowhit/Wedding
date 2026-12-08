import { checkText, collectErrors, endsTooLate, isValidDate, readText } from './common.js';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIELDS = ['title', 'starts_on', 'starts_at', 'ends_at', 'location', 'attendees', 'notes', 'vendor_id'];
const LIMITS = Object.freeze({ title: 200, location: 200, attendees: 500, notes: 2000 });

/**
 * One appointment: a title and a date, with optional times, place, attendees and notes.
 * An end time needs a start time. An end earlier than the start is the next day (a dinner from
 * 10 PM to 12:30 AM), up to 12 hours after the start, as on the event-day schedule.
 * @param {object} [body] - req.body
 * @param {string[]} [vendorIds] - Ids of this wedding's vendors; any other vendor id is refused.
 * @returns {{values: object, data: {title: string, startsOn: string, startsAt: string|null, endsAt: string|null, location: string|null, attendees: string|null, notes: string|null, vendorId: string|null}, errors: Array}}
 */
const validateAppointment = (body = {}, vendorIds = []) => {
    const values = Object.fromEntries(FIELDS.map((field) => [field, readText(body[field])]));
    const { errors, fail } = collectErrors();

    checkText(fail, 'title', values.title, { required: true, max: LIMITS.title });
    if (values.starts_on.length === 0) fail('starts_on', 'validation.required');
    else if (!isValidDate(values.starts_on)) fail('starts_on', 'validation.date');
    const startOk = values.starts_at.length > 0 && TIME_PATTERN.test(values.starts_at);
    if (values.starts_at.length > 0 && !startOk) fail('starts_at', 'validation.time');
    if (values.ends_at.length > 0) {
        if (!TIME_PATTERN.test(values.ends_at)) fail('ends_at', 'validation.time');
        else if (values.starts_at.length === 0) fail('starts_at', 'appointments.needStart');
        else if (startOk && endsTooLate(values.starts_at, values.ends_at)) fail('ends_at', 'schedule.endTooLate');
    }
    for (const field of ['location', 'attendees', 'notes'])
        checkText(fail, field, values[field], { max: LIMITS[field] });
    if (values.vendor_id !== '' && !vendorIds.includes(values.vendor_id)) fail('vendor_id', 'validation.choice');

    const orNull = (text) => (text.length === 0 ? null : text);
    return {
        values,
        data: {
            title: values.title,
            startsOn: values.starts_on,
            startsAt: orNull(values.starts_at),
            endsAt: orNull(values.ends_at),
            location: orNull(values.location),
            attendees: orNull(values.attendees),
            notes: orNull(values.notes),
            vendorId: orNull(values.vendor_id)
        },
        errors
    };
};

export { validateAppointment };
