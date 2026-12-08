/**
 * Read-only checks for a restored database (the recovery runbook in
 * docs/architecture/database-and-migrations.md). Nothing here writes: the summary runs inside a
 * READ ONLY transaction, so even a mistaken target cannot be changed.
 */

// A restore drill goes into a throwaway database whose name says so.
const RESTORE_DB_NAME = /restore|test/i;

/**
 * Why a database URL should not be summarized without an explicit `--production`, or null when
 * its name marks it as a restore or test copy. Production is allowed only on request, because the
 * runbook compares the restored counts with the live ones; the summary is read-only either way.
 * @param {string|undefined} url - VERIFY_DB_URL.
 * @param {{production?: boolean}} [options] - production: the operator passed `--production`.
 * @returns {string|null}
 */
const unsafeVerifyDbReason = (url, { production = false } = {}) => {
    if (!url) return 'VERIFY_DB_URL is not set';
    let name;
    try {
        name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    } catch {
        return 'VERIFY_DB_URL is not a valid connection URL';
    }
    if (!name) return 'VERIFY_DB_URL names no database';
    if (production || RESTORE_DB_NAME.test(name)) return null;
    return `database "${name}" is not named as a restore or test copy (its name has no "restore" or "test"). Pass --production to summarize the live database read-only`;
};

/**
 * Row counts of every table in the public schema and the last applied migration, read in one
 * READ ONLY transaction so the counts are consistent with each other. Table names come from the
 * catalogue and are quoted by PostgreSQL (`format('%I')`), never from input.
 * @param {import('pg').ClientBase} client - A connected client (not a pool: the transaction needs one connection).
 * @returns {Promise<{tables: Array<{name: string, rows: number}>, lastMigration: {filename: string, appliedAt: Date}|null}>}
 */
const summarizeDatabase = async (client) => {
    await client.query('BEGIN TRANSACTION READ ONLY;');
    try {
        const tables = await client.query(
            `SELECT table_name AS name,
                    (xpath('/row/c/text()',
                           query_to_xml(format('SELECT COUNT(*) AS c FROM %I.%I', table_schema, table_name),
                                        false, true, '')))[1]::text::bigint AS rows
             FROM information_schema.tables
             WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
             ORDER BY table_name;`
        );
        const hasMigrations = await client.query(
            "SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present;"
        );
        let lastMigration = null;
        if (hasMigrations.rows[0].present) {
            const last = await client.query(
                'SELECT filename, applied_at FROM schema_migrations ORDER BY filename DESC LIMIT 1;'
            );
            if (last.rows[0]) lastMigration = { filename: last.rows[0].filename, appliedAt: last.rows[0].applied_at };
        }
        return {
            tables: tables.rows.map((row) => ({ name: row.name, rows: Number(row.rows) })),
            lastMigration
        };
    } finally {
        // Read-only: there is nothing to commit, and ending this way never writes.
        await client.query('ROLLBACK;');
    }
};

/**
 * Plain-text report of a summary: one line per table, then the total and the last migration.
 * Counts only, never row contents, so it is safe to paste into a ticket.
 * @param {{tables: Array<{name: string, rows: number}>, lastMigration: {filename: string, appliedAt: Date}|null}} summary
 * @returns {string}
 */
const formatSummary = ({ tables, lastMigration }) => {
    const width = Math.max(5, ...tables.map((table) => table.name.length));
    const lines = tables.map((table) => `${table.name.padEnd(width)}  ${table.rows}`);
    const total = tables.reduce((sum, table) => sum + table.rows, 0);
    lines.push(`${'TOTAL'.padEnd(width)}  ${total}`);
    lines.push(
        lastMigration
            ? `Last migration: ${lastMigration.filename} (applied ${lastMigration.appliedAt.toISOString()})`
            : 'Last migration: none (schema_migrations is missing or empty)'
    );
    return lines.join('\n');
};

export { unsafeVerifyDbReason, summarizeDatabase, formatSummary };
