import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { summarizeDatabase } from '../../src/db/restore-check.js';

const run = promisify(execFile);

describe('verify-restore', { skip: skipWithoutDb }, () => {
    let app;

    before(async () => {
        app = await startTestApp();
        await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });

    after(async () => app?.close());

    it('counts every table and names the last migration', async () => {
        const client = await app.pool.connect();
        try {
            const { tables, lastMigration } = await summarizeDatabase(client);
            const rows = new Map(tables.map((table) => [table.name, table.rows]));
            assert.equal(rows.get('users'), 1);
            assert.ok(rows.get('weddings') >= 1);
            assert.ok(rows.has('schema_migrations'));
            const newest = (await app.pool.query('SELECT MAX(filename) AS f FROM schema_migrations;')).rows[0].f;
            assert.equal(lastMigration.filename, newest);
        } finally {
            client.release();
        }
    });

    it('cannot write, and leaves no transaction open', async () => {
        const client = await app.pool.connect();
        try {
            await summarizeDatabase(client);
            const state = await client.query('SELECT current_setting($1) AS ro;', ['transaction_read_only']);
            assert.equal(state.rows[0].ro, 'off', 'the read-only transaction was ended');
            await client.query('BEGIN TRANSACTION READ ONLY;');
            await assert.rejects(client.query("UPDATE users SET display_name = 'x';"), /read-only transaction/);
            await client.query('ROLLBACK;');
        } finally {
            client.release();
        }
        const name = await app.pool.query('SELECT display_name FROM users;');
        assert.equal(name.rows[0].display_name, 'Ana');
    });

    it('the script prints counts for a test database and refuses a live-looking name', async () => {
        const env = { ...process.env, VERIFY_DB_URL: process.env.TEST_DB_URL };
        const { stdout } = await run(process.execPath, ['scripts/verify-restore.js'], { env });
        assert.match(stdout, /^users\s+1$/m);
        assert.match(stdout, /^Last migration: \d{3}_/m);

        const live = 'postgresql://app:s3cret-pw@127.0.0.1/forever_planner';
        await assert.rejects(
            run(process.execPath, ['scripts/verify-restore.js'], { env: { ...env, VERIFY_DB_URL: live } }),
            (err) => /Pass --production/.test(err.stderr) && !err.stderr.includes('s3cret-pw')
        );
    });
});
