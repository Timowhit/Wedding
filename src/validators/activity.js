/** A timestamp exactly as models/activity.js hands it out (to_json of a timestamptz). */
const CURSOR = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

/**
 * The activity log's "older than" cursor, or null when absent or not one the database accepts.
 * It is passed through as text, never through Date, which would drop its microseconds.
 * @param {unknown} value - req.query.before
 * @returns {string|null}
 */
const readActivityCursor = (value) => (typeof value === 'string' && CURSOR.test(value) ? value : null);

export { readActivityCursor };
