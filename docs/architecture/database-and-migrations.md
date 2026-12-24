# Database and migrations

## 1. Purpose and scope

How the app talks to PostgreSQL, how the schema changes, how integrity and concurrency are enforced, and how tests use a database safely. The table list is in README "Database Schema"; this document holds the rules.

## 2. Components and files

| Concern                 | Where                                                                                                                |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Pool and helpers        | `src/models/db.js`: default export `{ query }`, `pool`, `withTransaction`, `testConnection`, `PG_ERRORS`             |
| Models (all SQL)        | `src/models/*.js`, one file per area                                                                                 |
| Migration runner        | `src/db/migrate.js` (`migrate(pool)`), `scripts/migrate.js` (`npm run migrate`)                                      |
| Pre-deploy check        | `src/db/predeploy.js` (`runPredeploy`), `scripts/predeploy.js` (`npm run predeploy`), `tests/unit/predeploy.test.js` |
| Migrations              | `src/db/migrations/NNN_name.sql`, applied in file-name order, recorded in `schema_migrations`                        |
| Shipped-migration check | `scripts/check-migrations.js` (`npm run check:migrations`, CI), `tests/unit/migrations.test.js`                      |
| Migration number check  | `scripts/check-migration-numbers.js` (`npm run check:migration-numbers`, CI), `tests/unit/migration-numbers.test.js` |
| Sessions                | `session` table (migration 007), `connect-pg-simple` in `src/app.js`                                                 |
| Test harness            | `tests/helpers/app.js` (`startTestApp`, `TestClient`), `tests/helpers/test-db.js` (disposable-database guard)        |
| Restore check           | `src/db/restore-check.js`, `scripts/verify-restore.js` (`npm run verify-restore`), read-only                         |

## 3. Current implementation and data flow

- Only `src/models/` and `src/db/` run SQL. `db.js` is the only module that imports `pg`. Controllers may orchestrate a transaction with `withTransaction(async (client) => …)` and pass `client` to model functions (as sign-up does), and may compare error codes with `PG_ERRORS`. ESLint enforces this boundary ([quality-gates.md](quality-gates.md)).
- `query(text, params)` is always parameterized (`$1..$n`); SQL text is never built from user input. Dynamic fragments (for example `vendorMoneySql(scope)`) only interpolate constants chosen in code.
- Models use explicit column lists. `users` is read through `PUBLIC_COLUMNS` (never `password_hash` unless signing in); `wedding_files` lists use `FILE_COLUMNS` (never `data`).
- TLS is strict by default (`DB_CA`, `DB_SSL_INSECURE` for troubleshooting, `DB_SSL_DISABLE` refused in production). With `NODE_ENV=development` and `ENABLE_SQL_LOGGING=true` every query is logged with its duration.
- `withTransaction` runs `BEGIN`/`COMMIT`, and `ROLLBACK` plus rethrow on any error.
- Concurrency is decided by the database: `UNIQUE` constraints (handled through `PG_ERRORS.UNIQUE_VIOLATION`), `CHECK` constraints on amounts and options, and `SELECT … FOR UPDATE` on the row that serialises a decision (founding counter, invoice, wedding being deleted, lead being booked, vendor receiving a proposal, music section reorder). Trials are cleaned with `FOR UPDATE SKIP LOCKED`.
- `migrate()` creates `schema_migrations`, then applies each unapplied file in its own transaction; a failing file is rolled back and stops the run. The whole run holds a session-level advisory lock (`hashtext('schema_migrations')`), so two overlapping deploys, or a deploy and a hand-run `npm run migrate`, never apply a file twice: the second run logs that it is waiting, then finds the files already applied (`tests/integration/migrate-lock.test.js`). The tests run every migration on a fresh schema for each test file.
- `npm run predeploy` (CLD-078) is meant as the host's pre-deploy command: it checks the required settings with the app's own `readConfig`, that the database answers (printing only an error code, never the address), then runs `migrate()`. Any of those failing exits 1 and stops the release. It then lists each optional integration (email, Stripe, legal details, Google, Spotify, Unsplash, feedback address) as on or off, never a value, and warns about those that are off without failing.
- After a deploy, `npm run smoke` (`src/utils/smoke.js`, `.github/workflows/smoke.yml`, daily and on demand against the repository variable `SMOKE_URL`) GETs `/`, `/login`, `/robots.txt` and `/sitemap.xml` of the live site with no cookies and fails on anything but a 200 with a Content-Security-Policy header. It never signs in or writes.

## 4. Rules and invariants

1. Schema changes are a new numbered file (`NNN_snake_case.sql`, next free number above `main`'s highest and unused by other open pull requests, three digits; `npm run check:migration-numbers` refuses anything else) written to be safe to run more than once (`IF NOT EXISTS`, guarded `DO` blocks). **Never edit, rename or delete a shipped migration** (one on `main`); CI and the Claude Code hook refuse it.
2. Preserve data: add columns nullable or with defaults, backfill in the migration, and drop only in a later migration once nothing reads the column (for example CLD-039).
3. Every wedding table has `wedding_id` with `ON DELETE CASCADE` to `weddings`, or `SET NULL` where the record must outlive the wedding (leads). Records kept for billing block deletion in `deleteWedding`.
4. Prefer database guarantees (foreign keys, `UNIQUE`, `CHECK`, composite keys) over application checks for integrity; the app may check first for a friendly message, but the database is the final judge. A link from one wedding row to another (a vendor member, vendor invite or appointment to its vendor, a guest to its hotel block) has a composite foreign key `(link_id, wedding_id)` against a `UNIQUE (id, wedding_id)` key, next to the single-column key that keeps the delete behaviour (migration 048). Follow that pattern for any new same-wedding link. A link table whose rows exist only for the link (`checklist_task_dependencies`, migration 051) puts the composite keys themselves on `ON DELETE CASCADE`.
5. Money columns are `NUMERIC(12,2)`; see [financial-calculations.md](financial-calculations.md).
6. Large binary data stays out of list queries.
7. Never run tests or migrations against production or a shared database. The test harness wipes the `public` schema of `TEST_DB_URL`, so `tests/helpers/test-db.js` refuses a URL whose database name does not contain `test` (override with `TEST_DB_DISPOSABLE=true` only for a database you created to throw away) and a URL equal to `DB_URL`.

## 5. Dependencies

Every model; sessions (`session` table); the reminder and trial-cleanup jobs (`scripts/`); Render's database (owner: backups ENG-008, storage ENG-003).

## 6. Known issues

From README "Known Issues": legacy `user_id` columns on feature tables are unread; `000_Merged_1-6.sql` duplicates `001`–`006` (both idempotent); migration 007's foreign keys are `NOT VALID` until validated by hand. Two shipped migrations share the number 052 (`052_agencies.sql`, PR #98, and `052_decision_task_templates.sql`, PR #99); they touch different tables and apply in file-name order, and `SHIPPED_SHARED_NUMBERS` in `tests/unit/migrations.test.js` allows only that repeat (CLD-076 is the check that would have caught it). `TRIAL_DAYS` is repeated in migration 037's trigger ([billing-and-entitlements.md](billing-and-entitlements.md)).

## 7. Failure scenarios and recovery

| Failure                         | Behaviour                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Database unreachable at start   | `server.js` refuses to start (`testConnection`)                                                                                                                                                                                                                                                                                                  |
| Database error during a request | Express 5 forwards the rejection to `handleError` (`src/middleware/errors.js`): generic translated 500; the log gets a request ID, method, matched route pattern, error code, message and stack only, never the whole error (a PostgreSQL `detail` quotes row values such as an email) or the request path (it can hold an RSVP or invite token) |
| Constraint violation            | models or controllers map `PG_ERRORS` codes to a form error (duplicate name, missing parent)                                                                                                                                                                                                                                                     |
| Error inside `withTransaction`  | rolled back, rethrown                                                                                                                                                                                                                                                                                                                            |
| Migration fails                 | that file is rolled back; earlier files stay applied; the run stops                                                                                                                                                                                                                                                                              |
| Idle client error               | logged by the pool's `error` listener; the process keeps running                                                                                                                                                                                                                                                                                 |

### Backups and recovery

What Render provides (its [recovery documentation](https://render.com/docs/postgresql-backups), read 2026-12-08; check it again before relying on it): **no backups at all on the Free database plan**; on a paid database, point-in-time recovery over the past 3 days (Hobby workspace) or 7 days (Pro workspace or higher), restored into a **new** database, never over the old one; and logical exports made on demand from the database's Recovery page, kept 7 days. Which plan production is on, and whether exports are taken regularly, is the owner's to confirm (ENG-008).

To recover (owner, in the Render dashboard; nothing here runs against production without them):

1. **Before restoring**, take the live counts if the database still answers: `VERIFY_DB_URL=<live external URL> npm run verify-restore -- --production` and keep the output. It only reads.
2. **Restore into a new database:** the database's Recovery page, Point-in-Time Recovery, a name containing `restore` (for example `forever-planner-restore-2026-12-08`) and a time at least ten minutes ago; wait for "Available". From an export instead: create an empty database and `pg_restore --clean --if-exists --no-owner --no-privileges --format=directory` into it.
3. **Check it:** `VERIFY_DB_URL=<restored external URL> npm run verify-restore`. Compare with step 1: the same last migration, and counts no higher than live for tables that only grow (`users`, `weddings`, `activity_log`, `email_log`). Sign in to a copy of the app pointed at it if in doubt.
4. **Bring the schema up to date** if the restore is older than the last deploy: `DB_URL=<restored URL> npm run migrate` (migrations are forward-only and idempotent, so this only adds what is missing).
5. **Switch the app:** set `DB_URL` on the web service and the cron jobs (one Environment Group keeps them together) to the restored database's internal URL, and redeploy. Sessions are in the database, so people signed in after the restore point sign in again.
6. **Afterwards:** keep the old database suspended, not deleted, until the restored one has run for a few days; record the incident, the restore point and what was lost (the minutes between the restore point and the failure) in `notes/`.

Drill this once on a restore database before launch, and after any change of database plan. Migrations never undo themselves: rolling back a bad release means deploying the previous code, and a migration that must be reversed is a new forward migration.

## 8. Tests and verification

`tests/unit/migrations.test.js` (naming, unique numbers), `tests/integration/schema-integrity.test.js` (same-wedding links refused, every foreign key to `weddings` cascades or sets null, templates are copies), `tests/unit/restore-check.test.js` and `tests/integration/verify-restore.test.js` (restore check: name guard, counts, read-only), `tests/unit/test-db-guard.test.js`, `npm run check:migrations` (no shipped file changed against `origin/main`), every integration test (fresh migrate per file), concurrency tests in `planner.test.js` (founding claims), `invoices.test.js`, `leads.test.js`, `wedding-delete.test.js`. For a new migration also check an upgraded database: run `npm run migrate` against a copy that has the previous schema and data.

## 9. Related documentation

README "Database Schema", "Known Issues" and "Testing" · [authorization-and-tenancy.md](authorization-and-tenancy.md) · [quality-gates.md](quality-gates.md)
