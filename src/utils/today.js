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

export {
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
