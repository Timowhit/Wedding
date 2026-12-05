/**
 * Guard for the integration-test database. The harness drops and recreates the `public` schema
 * of TEST_DB_URL for every test file, so pointing it at a real database would destroy that data.
 */

const DISPOSABLE_NAME = /test/i;

/**
 * Why a TEST_DB_URL must not be wiped, or null when it looks disposable. A database counts as
 * disposable when its name contains "test" (as in the README and CI), or when the person running
 * the tests says so with TEST_DB_DISPOSABLE=true. A URL equal to DB_URL (the app's own database) is
 * always refused.
 * @param {string|undefined} url - TEST_DB_URL.
 * @param {{DB_URL?: string, TEST_DB_DISPOSABLE?: string}} [env]
 * @returns {string|null}
 */
const unsafeTestDbReason = (url, env = {}) => {
    if (!url) return 'TEST_DB_URL is not set';
    let name;
    try {
        name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    } catch {
        return 'TEST_DB_URL is not a valid connection URL';
    }
    if (env.DB_URL && env.DB_URL.trim() === url.trim()) {
        return 'TEST_DB_URL is the same as DB_URL; integration tests would wipe the app database';
    }
    if (env.TEST_DB_DISPOSABLE === 'true') return null;
    if (!name) return 'TEST_DB_URL names no database';
    if (!DISPOSABLE_NAME.test(name)) {
        return `database "${name}" does not look disposable (its name has no "test"); integration tests drop its public schema. Use a throwaway database, or set TEST_DB_DISPOSABLE=true if this one really is`;
    }
    return null;
};

/**
 * Throws unless TEST_DB_URL looks disposable (see unsafeTestDbReason).
 * @param {string|undefined} url
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {void}
 * @throws {Error} When the database must not be wiped.
 */
const assertDisposableTestDb = (url, env = process.env) => {
    const reason = unsafeTestDbReason(url, env);
    if (reason) throw new Error(`Refusing to run integration tests: ${reason}.`);
};

export { unsafeTestDbReason, assertDisposableTestDb };
