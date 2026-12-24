import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runPredeploy } from '../../src/db/predeploy.js';

const SECRET = 'x'.repeat(40);
const goodEnv = {
    NODE_ENV: 'production',
    DB_URL: 'postgres://user:hunter2@db.internal/app',
    SESSION_SECRET: SECRET,
    APP_URL: 'https://app.example.com'
};

/** Runs the check with fakes and collects what it printed. */
const run = async ({
    env = goodEnv,
    query = async () => ({ rows: [] }),
    migrate = async () => [],
    integrations = []
} = {}) => {
    const lines = [];
    const calls = [];
    const result = await runPredeploy({
        env,
        pool: { query: (sql) => (calls.push(sql), query(sql)) },
        migrate: async (pool, options) => (calls.push('migrate'), migrate(pool, options)),
        integrations,
        log: (line) => lines.push(line),
        warn: (line) => lines.push(`WARN ${line}`)
    });
    return { result, lines, calls, output: lines.join('\n') };
};

describe('pre-deploy check (CLD-078)', () => {
    it('passes with the required settings, runs the migrations and reports integrations that are off', async () => {
        const { result, output, calls } = await run({
            migrate: async () => ['071_new.sql'],
            integrations: [
                { name: 'Email (SMTP)', on: true },
                { name: 'Billing (Stripe)', on: false }
            ]
        });
        assert.deepEqual(result, { ok: true, applied: ['071_new.sql'], off: ['Billing (Stripe)'] });
        assert.deepEqual(calls, ['SELECT 1;', 'migrate']);
        assert.match(output, /1 migration\(s\) applied\./);
        assert.match(output, /Email \(SMTP\): on/);
        assert.match(
            output,
            /WARN Optional and off in this environment \(the app runs without them\): Billing \(Stripe\)\./
        );
    });

    it('says the database is up to date when nothing was pending, and warns about nothing when all is on', async () => {
        const { result, output } = await run({ integrations: [{ name: 'Email (SMTP)', on: true }] });
        assert.equal(result.ok, true);
        assert.match(output, /Database is up to date\./);
        assert.doesNotMatch(output, /WARN/);
    });

    it('stops on a missing or weak required setting before touching the database', async () => {
        for (const env of [
            { ...goodEnv, DB_URL: '' },
            { ...goodEnv, SESSION_SECRET: 'short' },
            { ...goodEnv, APP_URL: '' }
        ]) {
            const { result, calls, output } = await run({ env });
            assert.equal(result.ok, false);
            assert.deepEqual(calls, [], 'no database call');
            assert.match(output, /WARN Pre-deploy check failed: /);
        }
    });

    it('stops when the database does not answer, naming the error code but never the address', async () => {
        const { result, calls, output } = await run({
            query: async () => {
                throw Object.assign(new Error('connect ECONNREFUSED user:hunter2@db.internal'), {
                    code: 'ECONNREFUSED'
                });
            }
        });
        assert.equal(result.ok, false);
        assert.deepEqual(calls, ['SELECT 1;'], 'no migration without a database');
        assert.match(output, /the database did not answer \(ECONNREFUSED\)/);
        assert.doesNotMatch(output, /hunter2|db\.internal/);
    });

    it('stops when a migration fails', async () => {
        const { result, output } = await run({
            migrate: async () => {
                throw new Error('071_new.sql: column "x" already exists');
            }
        });
        assert.equal(result.ok, false);
        assert.match(output, /a migration did not apply: 071_new\.sql/);
    });

    it('never prints a setting’s value', async () => {
        const { output } = await run({ integrations: [{ name: 'Billing (Stripe)', on: false }] });
        assert.doesNotMatch(output, new RegExp(`${SECRET}|hunter2|app\\.example\\.com`));
    });
});
