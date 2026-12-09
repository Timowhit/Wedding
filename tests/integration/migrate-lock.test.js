import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { skipWithoutDb, startTestApp } from '../helpers/app.js';

const MIGRATION_FILES = (await readdir(new URL('../../src/db/migrations/', import.meta.url))).filter((file) =>
    file.endsWith('.sql')
);

describe('migrations: overlapping runs are serialised by an advisory lock', { skip: skipWithoutDb }, () => {
    let app;
    let migrate;
    let MIGRATION_LOCK;
    const resetSchema = () => app.pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');

    before(async () => {
        app = await startTestApp();
        ({ migrate, MIGRATION_LOCK } = await import('../../src/db/migrate.js'));
    });
    after(async () => app?.close());

    it('two runs started together on an empty database apply every file exactly once', async () => {
        await resetSchema();
        const [first, second] = await Promise.all([migrate(app.pool), migrate(app.pool)]);
        assert.equal(first.length + second.length, MIGRATION_FILES.length);
        assert.ok(first.length === 0 || second.length === 0, 'one run did all the work, the other found it done');
        const { rows } = await app.pool.query('SELECT count(*)::int AS n FROM schema_migrations;');
        assert.equal(rows[0].n, MIGRATION_FILES.length);
    });

    it('a run waits while another holds the lock, then finds nothing left to apply', async () => {
        const holder = await app.pool.connect();
        try {
            await holder.query('SELECT pg_advisory_lock(hashtext($1));', [MIGRATION_LOCK]);
            const messages = [];
            let finished = false;
            const run = migrate(app.pool, { log: (message) => messages.push(message) }).then((ran) => {
                finished = true;
                return ran;
            });
            // Give the run time to reach the lock; it must still be waiting.
            await new Promise((resolve) => setTimeout(resolve, 200));
            assert.equal(finished, false);
            assert.match(messages.join('\n'), /Another migration run is in progress/);

            await holder.query('SELECT pg_advisory_unlock(hashtext($1));', [MIGRATION_LOCK]);
            assert.deepEqual(await run, []);
        } finally {
            holder.release();
        }
    });

    it('releases the lock after a run, and after a failing run', async () => {
        // Another session can take the lock only if the run let it go.
        const lockFree = async () => {
            const other = await app.pool.connect();
            try {
                const { rows } = await other.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked;', [
                    MIGRATION_LOCK
                ]);
                if (rows[0].locked) await other.query('SELECT pg_advisory_unlock(hashtext($1));', [MIGRATION_LOCK]);
                return rows[0].locked;
            } finally {
                other.release();
            }
        };
        await migrate(app.pool);
        assert.ok(await lockFree());

        // A schema_migrations table that refuses every row makes the first file's run fail.
        await resetSchema();
        await app.pool.query(
            'CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY CHECK (false), applied_at TIMESTAMPTZ);'
        );
        await assert.rejects(migrate(app.pool), /Migration .+ failed/);
        assert.ok(await lockFree());
    });
});
