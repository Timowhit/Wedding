/** A timestamp exactly as models/activity.js hands it out (to_json of a timestamptz). */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The activity log's "older than" cursor, `<timestamp>~<id>`, or null when absent or not one the
 * database accepts. A bare timestamp (links made before CLD-011) still works, with no id. The
 * timestamp is passed through as text, never through Date, which would drop its microseconds.
 * @param {unknown} value - req.query.before
 * @returns {{at: string, id: string|null}|null}
 */
const readActivityCursor = (value) => {
    if (typeof value !== 'string') return null;
    const [at, id = null, ...rest] = value.split('~');
    if (rest.length > 0 || !TIMESTAMP.test(at) || (id !== null && !UUID.test(id))) return null;
    return { at, id };
};

export { readActivityCursor };
