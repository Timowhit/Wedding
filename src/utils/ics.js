/** iCalendar (RFC 5545) files for one appointment, so it can be added to a phone or desktop calendar. */

const CRLF = '\r\n';
// RFC 5545 §3.1: lines longer than 75 octets are folded, continuing with a space.
const MAX_LINE_OCTETS = 75;
const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
/** How long an appointment with a start time but no end time lasts in the calendar. */
const DEFAULT_DURATION_MINUTES = 60;
const UID_DOMAIN = 'forever-planner';

/** Text values escape backslashes, commas, semicolons and new lines (§3.3.11). */
const escapeText = (value) =>
    String(value)
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r\n|\r|\n/g, '\\n');

/** Folds a content line at 75 octets, never inside a multi-byte character. */
const fold = (line) => {
    const parts = [];
    let current = '';
    let limit = MAX_LINE_OCTETS;
    for (const char of line) {
        if (Buffer.byteLength(current + char) > limit) {
            parts.push(current);
            current = '';
            limit = MAX_LINE_OCTETS - 1; // the leading space of a continuation line counts
        }
        current += char;
    }
    parts.push(current);
    return parts.join(`${CRLF} `);
};

const digits = (value) => value.replace(/[-:]/g, '');

/** "YYYY-MM-DD" + "HH:MM" read as a wall-clock time, shifted by `minutes`; returns "YYYYMMDDTHHMMSS". */
const localStamp = (date, time, minutes = 0) => {
    const shifted = new Date(Date.parse(`${date}T${time}:00Z`) + minutes * MS_PER_MINUTE);
    return `${digits(shifted.toISOString().slice(0, 19))}`;
};

const nextDay = (date) => digits(new Date(Date.parse(`${date}T00:00:00Z`) + MS_PER_DAY).toISOString().slice(0, 10));

/**
 * The start and end lines. Times are "floating" (no time zone), so the calendar shows the same
 * wall-clock time the app does, wherever the phone is; untimed appointments are all-day events.
 */
const whenLines = ({ starts_on: date, starts_at: start, ends_at: end }) => {
    if (!start) return [`DTSTART;VALUE=DATE:${digits(date)}`, `DTEND;VALUE=DATE:${nextDay(date)}`];
    return [
        `DTSTART:${localStamp(date, start)}`,
        `DTEND:${end ? localStamp(date, end) : localStamp(date, start, DEFAULT_DURATION_MINUTES)}`
    ];
};

/**
 * One appointment as an .ics file.
 * @param {{id: string, title: string, starts_on: string, starts_at: string|null, ends_at: string|null, location?: string|null}} appointment
 *        Dates as "YYYY-MM-DD", times as "HH:MM" (what models/appointments.js returns).
 * @param {{now?: Date, description?: string|null}} [options] - `description` is already translated text.
 * @returns {string} The file, with CRLF line ends.
 */
const buildIcs = (appointment, { now = new Date(), description = null } = {}) => {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Forever Planner//Appointments//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:${appointment.id}@${UID_DOMAIN}`,
        `DTSTAMP:${digits(now.toISOString().slice(0, 19))}Z`,
        ...whenLines(appointment),
        `SUMMARY:${escapeText(appointment.title)}`
    ];
    if (appointment.location) lines.push(`LOCATION:${escapeText(appointment.location)}`);
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.map(fold).join(CRLF) + CRLF;
};

export { buildIcs };
