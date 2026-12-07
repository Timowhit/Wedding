import db from './db.js';
import { isValidTimeZone } from '../utils/today.js';

const FALLBACK_TIME_ZONE = 'UTC';

/**
 * Adds one change to a wedding's log.
 * @param {string} weddingId
 * @param {{userId: string|null, actorName: string, key: string, vars?: object}} entry - key: an i18n key.
 * @returns {Promise<void>}
 */
const recordActivity = async (weddingId, { userId, actorName, key, vars = {} }) => {
    await db.query(
        `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars) VALUES ($1, $2, $3, $4, $5);`,
        [weddingId, userId, actorName, key, JSON.stringify(vars)]
    );
};

/**
 * A page of a wedding's log, newest first, with each day and time in the app's time zone.
 * @param {string} weddingId
 * @param {{before?: string|null, limit: number, timeZone?: string}} options - before: an ISO
 *   timestamp; only older entries are returned.
 * @returns {Promise<{entries: Array<{actor_name: string, key: string, vars: object, day: string, time: string}>, nextBefore: string|null}>}
 *   nextBefore: the cursor for the next (older) page, or null when this is the last.
 */
const findActivity = async (weddingId, { before = null, limit, timeZone = process.env.APP_TIME_ZONE }) => {
    const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE;
    const result = await db.query(
        `SELECT actor_name, key, vars,
                to_char(created_at AT TIME ZONE $4, 'YYYY-MM-DD') AS day,
                to_char(created_at AT TIME ZONE $4, 'HH24:MI') AS time,
                to_json(created_at) #>> '{}' AS at
         FROM activity_log
         WHERE wedding_id = $1 AND ($2::timestamptz IS NULL OR created_at < $2)
         ORDER BY created_at DESC
         LIMIT $3;`,
        [weddingId, before, limit + 1, zone]
    );
    const entries = result.rows.slice(0, limit);
    return {
        entries,
        nextBefore: result.rows.length > limit ? entries[entries.length - 1].at : null
    };
};

/**
 * A wedding's recent log entries of the given kinds, newest first, with each day and time in
 * the app's time zone (day-of mode's last-minute changes).
 * @param {string} weddingId
 * @param {{keys: string[], hours: number, limit: number, timeZone?: string}} options - keys: the
 *   messages to include; hours: how far back.
 * @returns {Promise<Array<{actor_name: string, key: string, vars: object, day: string, time: string}>>}
 */
const findRecentActivity = async (weddingId, { keys, hours, limit, timeZone = process.env.APP_TIME_ZONE }) => {
    const zone = isValidTimeZone(timeZone) ? timeZone : FALLBACK_TIME_ZONE;
    const result = await db.query(
        `SELECT actor_name, key, vars,
                to_char(created_at AT TIME ZONE $5, 'YYYY-MM-DD') AS day,
                to_char(created_at AT TIME ZONE $5, 'HH24:MI') AS time
         FROM activity_log
         WHERE wedding_id = $1 AND key = ANY($2::text[]) AND created_at > NOW() - make_interval(hours => $3)
         ORDER BY created_at DESC
         LIMIT $4;`,
        [weddingId, keys, hours, limit, zone]
    );
    return result.rows;
};

export { recordActivity, findActivity, findRecentActivity };
