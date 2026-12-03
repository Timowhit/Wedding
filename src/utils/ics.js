/** iCalendar (RFC 5545) files for one appointment, so it can be added to a phone or desktop calendar. */

const CRLF = '\r\n';
// RFC 5545 §3.1: lines longer than 75 octets are folded, continuing with a space.
const MAX_LINE_OCTETS = 75;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_DAY = 24 * 60 * MS_PER_MINUTE;
/** How long an appointment with a start time but no end time lasts in the calendar. */
const DEFAULT_DURATION_MINUTES = 60;
const UID_DOMAIN = 'forever-planner';

// Control characters other than tab and new lines are not allowed in TEXT values; strict calendars refuse them.
const ALLOWED_CONTROL = new Set([9, 10, 13]); // tab and line ends (line ends are escaped below)
const FIRST_PRINTABLE = 32;
const DELETE = 127;
const isAllowedChar = (char) => {
    const code = char.charCodeAt(0);
    return ALLOWED_CONTROL.has(code) || (code >= FIRST_PRINTABLE && code !== DELETE);
};

/** Text values escape backslashes, commas, semicolons and new lines (§3.3.11). */
const escapeText = (value) =>
    [...String(value)]
        .filter(isAllowedChar)
        .join('')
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

const utcStamp = (moment) => `${digits(new Date(moment).toISOString().slice(0, 19))}Z`;

/** How far `timeZone` is ahead of UTC at a moment, in milliseconds. */
const zoneOffset = (moment, timeZone) => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone,
            hourCycle: 'h23',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        })
            .formatToParts(moment)
            .map((part) => [part.type, part.value])
    );
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return asUtc - moment;
};

/**
 * "YYYY-MM-DD" + "HH:MM" as a wall-clock time in `timeZone`, shifted by `minutes`, as a UTC stamp.
 * The offset is looked up twice so a time next to a daylight-saving change lands on the right side.
 */
const wallClockToUtc = (date, time, timeZone, minutes = 0) => {
    const wall = Date.parse(`${date}T${time}:00Z`) + minutes * MS_PER_MINUTE;
    const guess = wall - zoneOffset(wall, timeZone);
    return utcStamp(wall - zoneOffset(guess, timeZone));
};

const nextDay = (date) => digits(new Date(Date.parse(`${date}T00:00:00Z`) + MS_PER_DAY).toISOString().slice(0, 10));

/**
 * The start and end lines. Times are the wedding's wall-clock times (APP_TIME_ZONE), sent as UTC
 * so a calendar in another zone shows the right moment; untimed appointments are all-day events.
 */
const whenLines = ({ starts_on: date, starts_at: start, ends_at: end }, timeZone) => {
    if (!start) return [`DTSTART;VALUE=DATE:${digits(date)}`, `DTEND;VALUE=DATE:${nextDay(date)}`];
    return [
        `DTSTART:${wallClockToUtc(date, start, timeZone)}`,
        `DTEND:${end ? wallClockToUtc(date, end, timeZone) : wallClockToUtc(date, start, timeZone, DEFAULT_DURATION_MINUTES)}`
    ];
};

/** Seconds between creation and the last edit: grows with every edit, so calendars replace their copy. */
const changeLines = ({ created_at: created, updated_at: updated }) => {
    if (!created || !updated) return [];
    const sequence = Math.max(0, Math.floor((new Date(updated) - new Date(created)) / MS_PER_SECOND));
    return [`SEQUENCE:${sequence}`, `LAST-MODIFIED:${utcStamp(updated)}`];
};

/**
 * One appointment as an .ics file.
 * @param {{id: string, title: string, starts_on: string, starts_at: string|null, ends_at: string|null, location?: string|null, created_at?: Date, updated_at?: Date}} appointment
 *        Dates as "YYYY-MM-DD", times as "HH:MM" (what models/appointments.js returns).
 * @param {{now?: Date, description?: string|null, timeZone?: string}} [options] - `description` is already
 *        translated text; `timeZone` is the IANA zone the times are in (already validated; default UTC).
 * @returns {string} The file, with CRLF line ends.
 */
const buildIcs = (appointment, { now = new Date(), description = null, timeZone = 'UTC' } = {}) => {
    const lines = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Forever Planner//Appointments//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        'BEGIN:VEVENT',
        `UID:${appointment.id}@${UID_DOMAIN}`,
        `DTSTAMP:${utcStamp(now)}`,
        ...changeLines(appointment),
        ...whenLines(appointment, timeZone),
        `SUMMARY:${escapeText(appointment.title)}`
    ];
    if (appointment.location) lines.push(`LOCATION:${escapeText(appointment.location)}`);
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    lines.push('END:VEVENT', 'END:VCALENDAR');
    return lines.map(fold).join(CRLF) + CRLF;
};

export { buildIcs };
