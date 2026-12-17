/**
 * iCalendar (RFC 5545): a file for one appointment, so it can be added to a phone or desktop
 * calendar, and the feed a calendar app subscribes to for calendar sync.
 */

const CRLF = '\r\n';
// RFC 5545 §3.1: lines longer than 75 octets are folded, continuing with a space.
const MAX_LINE_OCTETS = 75;
const MS_PER_SECOND = 1000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MINUTES_PER_DAY = 24 * 60;
const MS_PER_DAY = MINUTES_PER_DAY * MS_PER_MINUTE;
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
 * The start and end lines. Times are the wedding's wall-clock times (its own zone, or APP_TIME_ZONE), sent as UTC
 * so a calendar in another zone shows the right moment; untimed appointments are all-day events.
 * An end earlier than the start is on the next day (a dinner until 12:30 AM).
 */
const whenLines = ({ starts_on: date, starts_at: start, ends_at: end }, timeZone) => {
    if (!start) return [`DTSTART;VALUE=DATE:${digits(date)}`, `DTEND;VALUE=DATE:${nextDay(date)}`];
    // Shifting the wall-clock end by a whole day (not 24 hours of UTC) keeps it right across a DST change.
    const endUtc = end
        ? wallClockToUtc(date, end, timeZone, end < start ? MINUTES_PER_DAY : 0)
        : wallClockToUtc(date, start, timeZone, DEFAULT_DURATION_MINUTES);
    return [`DTSTART:${wallClockToUtc(date, start, timeZone)}`, `DTEND:${endUtc}`];
};

/** Seconds between creation and the last edit: grows with every edit, so calendars replace their copy. */
const changeLines = ({ created_at: created, updated_at: updated }) => {
    if (!created || !updated) return [];
    const sequence = Math.max(0, Math.floor((new Date(updated) - new Date(created)) / MS_PER_SECOND));
    return [`SEQUENCE:${sequence}`, `LAST-MODIFIED:${utcStamp(updated)}`];
};

/** One event's VEVENT lines. `uid` is unique and stable, so a calendar replaces its copy on change. */
const eventLines = (event, { now, description, timeZone }) => {
    const lines = [
        'BEGIN:VEVENT',
        `UID:${event.uid}@${UID_DOMAIN}`,
        `DTSTAMP:${utcStamp(now)}`,
        ...changeLines(event),
        ...whenLines(event, timeZone),
        `SUMMARY:${escapeText(event.title)}`
    ];
    if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
    if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
    if (event.url) lines.push(`URL:${event.url}`);
    lines.push('END:VEVENT');
    return lines;
};

const finish = (lines) => lines.map(fold).join(CRLF) + CRLF;

/**
 * One appointment as an .ics file.
 * @param {{id: string, title: string, starts_on: string, starts_at: string|null, ends_at: string|null, location?: string|null, created_at?: Date, updated_at?: Date}} appointment
 *        Dates as "YYYY-MM-DD", times as "HH:MM" (what models/appointments.js returns).
 * @param {{now?: Date, description?: string|null, timeZone?: string}} [options] - `description` is already
 *        translated text; `timeZone` is the IANA zone the times are in (already validated; default UTC).
 * @returns {string} The file, with CRLF line ends.
 */
const buildIcs = (appointment, { now = new Date(), description = null, timeZone = 'UTC' } = {}) =>
    finish([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Forever Planner//Appointments//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        // Times are sent in UTC; this only tells calendar apps which zone the wedding is in.
        `X-WR-TIMEZONE:${timeZone}`,
        ...eventLines({ ...appointment, uid: appointment.id }, { now, description, timeZone }),
        'END:VCALENDAR'
    ]);

/** How often a subscribed calendar is asked to check for changes (apps may check less often). */
const REFRESH_INTERVAL = 'PT1H';

/**
 * A calendar feed: many events in one named calendar, for calendar apps to subscribe to.
 * @param {Array<{uid: string, title: string, starts_on: string, starts_at?: string|null, ends_at?: string|null, location?: string|null, url?: string|null, timeZone?: string, created_at?: Date, updated_at?: Date}>} events
 *        `uid` is stable per event (e.g. "appointment-<id>"); dates "YYYY-MM-DD", times "HH:MM";
 *        `timeZone` (already validated): the zone of this event's times, when it is not the feed's.
 * @param {{name: string, now?: Date, timeZone?: string}} options - `name` is shown by the calendar app;
 *        `timeZone` is the zone of events that name none.
 * @returns {string} The feed, with CRLF line ends.
 */
const buildCalendarFeed = (events, { name, now = new Date(), timeZone = 'UTC' }) =>
    finish([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Forever Planner//Calendar//EN',
        'CALSCALE:GREGORIAN',
        'METHOD:PUBLISH',
        `X-WR-CALNAME:${escapeText(name)}`,
        `X-WR-TIMEZONE:${timeZone}`,
        `REFRESH-INTERVAL;VALUE=DURATION:${REFRESH_INTERVAL}`,
        `X-PUBLISHED-TTL:${REFRESH_INTERVAL}`,
        ...events.flatMap((event) =>
            eventLines(
                { starts_at: null, ends_at: null, ...event },
                { now, description: null, timeZone: event.timeZone ?? timeZone }
            )
        ),
        'END:VCALENDAR'
    ]);

export { buildIcs, buildCalendarFeed };
