import db from './db.js';
import { appTimeZone, isValidTimeZone } from '../utils/today.js';

/**
 * The day and time a moment falls on in `zone`, worked out here rather than with PostgreSQL's
 * AT TIME ZONE: a wedding's zone (CLD-082) is checked against Node's zone list, which the
 * database's own list may not match.
 */
const dayAndTime = (moment, zone) => {
    const parts = Object.fromEntries(
        new Intl.DateTimeFormat('en-CA', {
            timeZone: zone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23'
        })
            .formatToParts(moment)
            .map((part) => [part.type, part.value])
    );
    return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
};

/**
 * Adds `day` and `time` in the zone to each row, dropping the raw timestamp.
 * @param {Array<{created_at: Date}>} rows
 * @param {string} timeZone - An unknown zone falls back to the app's.
 * @returns {Array<{day: string, time: string}>}
 */
const withLocalTimes = (rows, timeZone) => {
    const zone = isValidTimeZone(timeZone) ? timeZone : appTimeZone();
    return rows.map(({ created_at: createdAt, ...row }) => ({ ...row, ...dayAndTime(createdAt, zone) }));
};

/**
 * Adds one change to a wedding's log. With `collapseMinutes`, a change that repeats the wedding's
 * latest entry (same person, key and values) within that many minutes is not added again, so
 * dragging one piece around a plan is one entry, not one per drop.
 * @param {string} weddingId
 * @param {{userId: string|null, actorName: string, key: string, vars?: object, collapseMinutes?: number}} entry - key: an i18n key.
 * @returns {Promise<void>}
 */
const recordActivity = async (weddingId, { userId, actorName, key, vars = {}, collapseMinutes = 0 }) => {
    await db.query(
        `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars)
         SELECT $1, $2, $3, $4, $5::jsonb
         WHERE $6::int = 0 OR NOT EXISTS (
             SELECT 1 FROM (
                 SELECT user_id, key, vars, created_at FROM activity_log
                 WHERE wedding_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1
             ) latest
             WHERE latest.user_id IS NOT DISTINCT FROM $2::uuid AND latest.key = $4 AND latest.vars = $5::jsonb
               AND latest.created_at > NOW() - make_interval(mins => $6::int)
         );`,
        [weddingId, userId, actorName, key, JSON.stringify(vars), collapseMinutes]
    );
};

/**
 * A page of a wedding's log, newest first, with each day and time in `timeZone` (the wedding's).
 * Pages on (created_at, id), so entries written in the same microsecond are never skipped.
 * @param {string} weddingId
 * @param {{before?: {at: string, id: string|null}|null, limit: number, timeZone?: string, hiddenSections?: string[]}} options -
 *   before: the cursor from the previous page (readActivityCursor); only older entries are returned.
 *   An `id` of null (a link from before CLD-011) pages on the timestamp alone. hiddenSections: key
 *   prefixes (such as "invoices") left out in the query, so a page is full even for someone who cannot see them.
 * @returns {Promise<{entries: Array<{actor_name: string, key: string, vars: object, day: string, time: string}>, nextBefore: string|null}>}
 *   nextBefore: the cursor for the next (older) page, `<timestamp>~<id>`, or null when this is the last.
 */
const findActivity = async (weddingId, { before = null, limit, timeZone = appTimeZone(), hiddenSections = [] }) => {
    const result = await db.query(
        `SELECT id, actor_name, key, vars, created_at, to_json(created_at) #>> '{}' AS at
         FROM activity_log
         WHERE wedding_id = $1
           AND ($2::timestamptz IS NULL
                OR ($3::uuid IS NULL AND created_at < $2)
                OR ($3::uuid IS NOT NULL AND (created_at, id) < ($2::timestamptz, $3::uuid)))
           AND NOT (split_part(key, '.', 1) = ANY($5::text[]))
         ORDER BY created_at DESC, id DESC
         LIMIT $4;`,
        [weddingId, before?.at ?? null, before?.id ?? null, limit + 1, hiddenSections]
    );
    const entries = withLocalTimes(result.rows.slice(0, limit), timeZone);
    const last = entries.at(-1);
    return {
        entries,
        nextBefore: result.rows.length > limit ? `${last.at}~${last.id}` : null
    };
};

/**
 * A wedding's recent log entries of the given kinds, newest first, with each day and time in
 * `timeZone`, the wedding's (day-of mode's last-minute changes).
 * @param {string} weddingId
 * @param {{keys: string[], hours: number, limit: number, timeZone?: string}} options - keys: the
 *   messages to include; hours: how far back.
 * @returns {Promise<Array<{actor_name: string, key: string, vars: object, day: string, time: string}>>}
 */
const findRecentActivity = async (weddingId, { keys, hours, limit, timeZone = appTimeZone() }) => {
    const result = await db.query(
        `SELECT actor_name, key, vars, created_at
         FROM activity_log
         WHERE wedding_id = $1 AND key = ANY($2::text[]) AND created_at > NOW() - make_interval(hours => $3)
         ORDER BY created_at DESC
         LIMIT $4;`,
        [weddingId, keys, hours, limit]
    );
    return withLocalTimes(result.rows, timeZone);
};

export { withLocalTimes, recordActivity, findActivity, findRecentActivity };
