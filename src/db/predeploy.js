import { readConfig } from '../app.js';

/**
 * The pre-deploy check (CLD-078), run as the host's pre-deploy command before a release takes
 * traffic: required settings (the same rules the app starts with), a database that answers, then
 * pending migrations. Optional integrations that are off are reported, never failed, and no
 * setting's value is ever printed.
 * @param {{env: NodeJS.ProcessEnv, pool: {query: Function}, migrate: Function, integrations: Array<{name: string, on: boolean}>, log?: Function, warn?: Function}} options
 * @returns {Promise<{ok: boolean, applied: string[], off: string[]}>} ok false means the release must stop.
 */
const runPredeploy = async ({ env, pool, migrate, integrations, log = console.info, warn = console.warn }) => {
    const fail = (message) => {
        warn(`Pre-deploy check failed: ${message}`);
        return { ok: false, applied: [], off: [] };
    };
    try {
        readConfig(env);
    } catch (error) {
        return fail(error.message);
    }
    log('Required settings: OK.');
    try {
        await pool.query('SELECT 1;');
    } catch (error) {
        // The code only: a connection error's message can carry the host or user name.
        return fail(`the database did not answer (${error.code ?? 'no error code'}).`);
    }
    log('Database: answering.');
    let applied;
    try {
        applied = await migrate(pool, { log });
    } catch (error) {
        return fail(`a migration did not apply: ${error.message}`);
    }
    log(applied.length === 0 ? 'Database is up to date.' : `${applied.length} migration(s) applied.`);
    const off = integrations.filter((integration) => !integration.on).map((integration) => integration.name);
    for (const integration of integrations) log(`${integration.name}: ${integration.on ? 'on' : 'off'}`);
    if (off.length > 0) warn(`Optional and off in this environment (the app runs without them): ${off.join(', ')}.`);
    return { ok: true, applied, off };
};

export { runPredeploy };
