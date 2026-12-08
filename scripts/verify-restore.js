/**
 * Prints the row count of every table and the last applied migration of a database, read-only,
 * to check a restored backup against the live database (recovery runbook in
 * docs/architecture/database-and-migrations.md "Backups and recovery").
 * Usage: VERIFY_DB_URL=postgresql://… npm run verify-restore [-- --production]
 * Without --production it refuses a database whose name has no "restore" or "test". TLS follows
 * the app's DB_CA / DB_SSL_INSECURE / DB_SSL_DISABLE settings.
 */
import pg from 'pg';
import { formatSummary, summarizeDatabase, unsafeVerifyDbReason } from '../src/db/restore-check.js';
import { buildSslOptions } from '../src/models/db.js';

const url = process.env.VERIFY_DB_URL;
const reason = unsafeVerifyDbReason(url, { production: process.argv.includes('--production') });
if (reason) {
    console.error(`verify-restore: ${reason}.`);
    process.exitCode = 1;
} else {
    const client = new pg.Client({ connectionString: url, ssl: buildSslOptions() });
    try {
        await client.connect();
        console.info(formatSummary(await summarizeDatabase(client)));
    } catch (err) {
        // The message only: a connection error can echo the URL, which holds the password.
        console.error(`verify-restore: ${err.code ?? 'error'}: ${err.message.replace(url, '<VERIFY_DB_URL>')}`);
        process.exitCode = 1;
    } finally {
        await client.end().catch(() => {});
    }
}
