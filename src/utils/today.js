const FALLBACK_TIME_ZONE = 'UTC';

/**
 * True when `name` is an IANA time zone this runtime knows (e.g. "America/New_York").
 * @param {unknown} name
 * @returns {boolean}
 */
const isValidTimeZone = (name) => {
    if (typeof name !== 'string' || name === '') return false;
    try {
        new Intl.DateTimeFormat('en-CA', { timeZone: name });
        return true;
    } catch {
        return false;
    }
};

/**
 * Today's date in the app's time zone, as YYYY-MM-DD. Day-based rules (overdue, "due in the
 * next 30 days", the date "Mark paid" records) use this instead of the server clock's date:
 * the server runs in UTC, so an evening in the Americas would otherwise already be tomorrow.
 * @param {string} [timeZone] - IANA name; defaults to APP_TIME_ZONE, falling back to UTC.
 * @returns {string}
 */
const todayIso = (timeZone = process.env.APP_TIME_ZONE) =>
    new Intl.DateTimeFormat('en-CA', {
        timeZone: isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());

/**
 * The calendar day (YYYY-MM-DD) a moment falls on in APP_TIME_ZONE, so a timestamp shows the
 * day the people planning see, not the server's.
 * @param {Date|string} moment
 * @param {string} [timeZone]
 * @returns {string}
 */
const dayIso = (moment, timeZone = process.env.APP_TIME_ZONE) =>
    new Intl.DateTimeFormat('en-CA', {
        timeZone: isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date(moment));

/**
 * The app-wide zone: APP_TIME_ZONE when it is a valid IANA name, otherwise UTC. Views that span
 * weddings (planner dashboard, calendar, reminder digests) and account pages use it.
 * @returns {string}
 */
const appTimeZone = () => (isValidTimeZone(process.env.APP_TIME_ZONE) ? process.env.APP_TIME_ZONE : FALLBACK_TIME_ZONE);

/**
 * The zone a wedding's day-based rules and calendar times are in: its own `time_zone`
 * (CLD-082) when set and valid, otherwise the app's zone, so weddings without one never shift.
 * @param {{time_zone?: string|null}|null|undefined} wedding
 * @returns {string}
 */
const weddingTimeZone = (wedding) => (isValidTimeZone(wedding?.time_zone) ? wedding.time_zone : appTimeZone());

/**
 * Today's date (YYYY-MM-DD) where the wedding is: a destination wedding's "today" can differ
 * from the app's around midnight.
 * @param {{time_zone?: string|null}|null|undefined} wedding
 * @returns {string}
 */
const weddingToday = (wedding) => todayIso(weddingTimeZone(wedding));

/**
 * Every zone this runtime knows, for the wedding's time zone picker. Sorted; always includes UTC.
 * @returns {string[]}
 */
const timeZoneNames = () => {
    const names = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
    return [...new Set([...names, FALLBACK_TIME_ZONE])].sort();
};

/**
 * The runtime's spelling of a named zone ("europe/lisbon" → "Europe/Lisbon"), or null when it is
 * not one of `timeZoneNames()`. Bare offsets such as "+05:00" are refused: they ignore daylight
 * saving, so a wedding's times would drift by an hour for half the year.
 * @param {unknown} name
 * @returns {string|null}
 */
const canonicalTimeZone = (name) => {
    if (!isValidTimeZone(name)) return null;
    const canonical = new Intl.DateTimeFormat('en-CA', { timeZone: name }).resolvedOptions().timeZone;
    return timeZoneNames().includes(canonical) ? canonical : null;
};

/**
 * The wall-clock time a moment falls on in a zone, as "HH:MM" (24-hour), ready for formatTime.
 * @param {Date|string} moment
 * @param {string} [timeZone] - IANA name; defaults to APP_TIME_ZONE, falling back to UTC.
 * @returns {string}
 */
const timeOfDay = (moment, timeZone = process.env.APP_TIME_ZONE) => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
            timeZone: isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE,
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        })
            .formatToParts(new Date(moment))
            .map((part) => [part.type, part.value])
    );
    return `${parts.hour}:${parts.minute}`;
};

/**
 * The wedding's date and wall-clock time right now, for rules that need the time of day as well
 * as the day (an appointment that ended an hour ago is no longer "coming up").
 * @param {{time_zone?: string|null}|null|undefined} wedding
 * @returns {{today: string, time: string}} YYYY-MM-DD and "HH:MM" (24-hour).
 */
const weddingNow = (wedding) => {
    const moment = Date.now();
    const zone = weddingTimeZone(wedding);
    return { today: dayIso(moment, zone), time: timeOfDay(moment, zone) };
};

/**
 * The day it is in each of several zones at the moment it is `today` in the app's zone, for views
 * that span weddings (CLD-098): a far-away wedding can already be on tomorrow, or still on
 * yesterday. Each zone's day is `today` shifted by how far that zone's date is from the app
 * zone's date right now, so a fixed `today` (tests, a re-run job) shifts the same way.
 * Unknown zones are left out: like weddingTimeZone, they fall back to the app's day.
 * @param {Array<string|null|undefined>} zones - Wedding `time_zone` values; duplicates are fine.
 * @param {string} [today] - YYYY-MM-DD in the app's zone.
 * @returns {{zones: string[], days: string[]}} Two lists of the same length, for SQL `unnest`.
 */
const zoneDays = (zones, today = todayIso()) => {
    const appDay = Date.parse(`${todayIso(appTimeZone())}T00:00:00Z`);
    const base = Date.parse(`${today}T00:00:00Z`);
    const known = [...new Set(zones)].filter(isValidTimeZone);
    return {
        zones: known,
        days: known.map((zone) =>
            new Date(base + (Date.parse(`${todayIso(zone)}T00:00:00Z`) - appDay)).toISOString().slice(0, 10)
        )
    };
};

/**
 * The day for one wedding from a zoneDays result, or `today` when its zone is not listed.
 * @param {{zones: string[], days: string[]}} table - From zoneDays.
 * @param {string|null|undefined} zone - The wedding's `time_zone`.
 * @param {string} today - YYYY-MM-DD in the app's zone.
 * @returns {string}
 */
const zoneDayOf = (table, zone, today) => {
    const index = table.zones.indexOf(zone);
    return index === -1 ? today : table.days[index];
};

export {
    zoneDays,
    zoneDayOf,
    weddingNow,
    isValidTimeZone,
    timeOfDay,
    todayIso,
    dayIso,
    appTimeZone,
    weddingTimeZone,
    weddingToday,
    canonicalTimeZone,
    timeZoneNames
};
