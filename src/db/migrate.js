import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
// Named like the app's other advisory locks (hashtext of a label); no other lock uses this label.
const MIGRATION_LOCK = 'schema_migrations';

/**
 * Applies the SQL files in src/db/migrations in file-name order. Applied files are recorded in
 * the schema_migrations table, so each one runs once however often this is called. Each file
 * runs in its own transaction: a failing file is rolled back and stops the run.
 *
 * The whole run holds a session-level advisory lock, so two overlapping deploys (or a deploy and
 * a hand-run `npm run migrate`) cannot apply the same file twice: the second run waits, then
 * finds the files already applied.
 * @param {import('pg').Pool} pool
 * @param {{log?: (message: string) => void}} [options]
 * @returns {Promise<string[]>} The files applied by this call.
 * @throws {Error} When a migration file fails (its transaction is rolled back).
 */
const migrate = async (pool, { log = () => {} } = {}) => {
    const client = await pool.connect();
    try {
        const { rows: tried } = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked;', [
            MIGRATION_LOCK
        ]);
        if (!tried[0].locked) {
            log('Another migration run is in progress; waiting for it to finish.');
            await client.query('SELECT pg_advisory_lock(hashtext($1));', [MIGRATION_LOCK]);
        }
        try {
            return await applyPending(client, log);
        } finally {
            await client.query('SELECT pg_advisory_unlock(hashtext($1));', [MIGRATION_LOCK]);
        }
    } finally {
        client.release();
    }
};

/** Runs the files not yet in schema_migrations, on a client that holds the migration lock. */
const applyPending = async (client, log) => {
    await client.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            filename   TEXT        PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);

    // Read after taking the lock, so a run that waited sees what the other run applied.
    const { rows } = await client.query('SELECT filename FROM schema_migrations;');
    const applied = new Set(rows.map((row) => row.filename));
    const files = (await readdir(MIGRATIONS_DIR)).filter((file) => file.endsWith('.sql')).sort();

    const ran = [];
    for (const file of files) {
        if (applied.has(file)) continue;

        const sql = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
        try {
            await client.query('BEGIN');
            await client.query(sql);
            await client.query('INSERT INTO schema_migrations (filename) VALUES ($1);', [file]);
            await client.query('COMMIT');
            log(`Applied ${file}`);
            ran.push(file);
        } catch (err) {
            await client.query('ROLLBACK');
            throw new Error(`Migration ${file} failed: ${err.message}`, { cause: err });
        }
    }
    return ran;
};

export { migrate, MIGRATION_LOCK };
