# Forever Planner: engineering contract

Server-rendered wedding-planning SaaS for planners and couples: Node.js 22.9+ (ES modules), Express 5, EJS, PostgreSQL through `pg`, PostgreSQL-backed sessions and a small progressive-enhancement script. Tests use `node:test`; ESLint, Prettier and GitHub Actions enforce quality. No frontend framework, bundler or TypeScript: do not add one without the owner's approval.

This file holds the rules that apply to every change. How each system works, and its detailed invariants, lives in [docs/architecture/](docs/architecture/README.md). Read the document for every system a change touches before editing it. Setup, routes and deployment are in [README.md](README.md).

## Where things are recorded

Each fact lives in exactly one place.

| What                                                                          | Where                                                                       |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Rules for every change (this file)                                            | `CLAUDE.md`                                                                 |
| How a system works, its invariants and its tests                              | [docs/architecture/](docs/architecture/README.md)                           |
| Which systems to check when you change one                                    | [Feature impact matrix](docs/architecture/feature-impact-matrix.md)         |
| What each automated check enforces                                            | [Quality gates](docs/architecture/quality-gates.md)                         |
| Open work for everyone (`ENG-` owner, `CLD-` Claude, `SHR-` shared, `REQ-`)   | [notes/actions.md](notes/actions.md), the only task tracker                 |
| Requests, plans, decisions, open questions (refer to tasks by ID, no status) | [notes/notes.md](notes/notes.md)                                            |
| QA findings (`QA-` IDs; Defect, Improvement, Enhancement)                     | [notes/tester_findings.md](notes/tester_findings.md)                        |
| Completed, superseded and retired work (append only)                         | [notes/archive.notes.md](notes/archive.notes.md)                            |
| Reusable workflows                                                            | `.claude/skills/` (feature development, security audit, QA, tester triage) |

Owner-only work (Render settings, secrets, browser and device checks, legal review, business decisions) is an `ENG-` or `SHR-` task in `notes/actions.md`; there is no separate `ACTIONS.md`. Tell the owner what is needed and never mark it done for them.

Working agreements:

- Task statuses: Not Started, In Progress, Blocked, Needs Verification, Deferred, Ongoing. Priority P0 to P2 or `Unprioritized`. Never invent an owner, priority or date. Keep IDs stable and never reuse one.
- Check a task against the code before changing its status. "Needs Verification" is valid; do not round it up to done.
- A pull request that finishes a task moves it to the archive in the same change, with source, owner, final status, date, verification evidence, implementation references and outcome. If tests were not run, the record says so.
- Review follow-ups become new `CLD-` tasks (one per objective, origin = PR number), not prose in notes.
- A lasting change to how a system works updates its architecture document in the same pull request. Link, don't copy: a rule is written once and referenced elsewhere.
- Documents are Markdown and Prettier checks them.

## Commands

- `npm run dev`: run locally (needs `.env`, see `.env.example`).
- `npm run migrate`: apply new migrations.
- `npm run check`: lint (including the architecture rules), format check, shipped-migration check and the test suite. Must pass before a change is done.
- `npm run build:themes`: regenerate `public/css/themes.css` after editing `src/themes.js` (never edit the CSS by hand; a test fails when it is stale).
- Integration tests need `TEST_DB_URL` pointing at a **disposable** database: every test file drops and recreates its `public` schema. The harness refuses a database whose name does not contain `test` unless `TEST_DB_DISPOSABLE=true`. Without `TEST_DB_URL` the integration tests are skipped, so "tests pass" without it means unit tests only: say so.

## Code style

- ES modules with `.js` extensions on relative imports. 4-space indentation, single quotes, semicolons (Prettier).
- JSDoc on every exported model, validator, service, middleware and utility function: what it does, `@param`, `@returns`, and `@throws` for expected database errors.
- Named constants instead of magic numbers (limits, durations, PostgreSQL error codes via `PG_ERRORS`).
- Comments explain _why_, not what. No "FIX:" changelog comments: history belongs in git.
- `console.info/warn/error` only (ESLint blocks `console.log`). Never log guest data, payment data, tokens or secrets.

## Layers

| Layer                                | Responsibility                                                                                                                                                                                       |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/index.js`                | The single list of routes. Every route states its access chain (`team`, `member`, `editor`, `owner`, `account`, `planner`, `asker`/`answerer`, `invoiceReader`/`invoiceManager`, or public).       |
| `src/middleware/`                    | Session user, wedding loading and role checks, plan access, CSRF, uploads, rate limits, activity log.                                                                                                |
| `src/controllers/`                   | Validate, then call models and services, then render or redirect. **No SQL.** On success `setFlash` then redirect (post/redirect/get). On validation errors re-render with status 400 and the values. |
| `src/validators/`                    | Pure functions returning `{ values, data, errors }`; errors are `{ field, key, vars? }` with an i18n `key`. No database or network.                                                                  |
| `src/models/`                        | All SQL: parameterized, scoped to the owner of the data, explicit column lists (never `SELECT *` on `users`: it would load `password_hash`). `withTransaction` for multi-step writes.             |
| `src/services/`                      | Third-party APIs through `fetchJson` (timeouts), failures as `ServiceError`. Never trust URLs from forms: look details up by id on the server.                                                     |
| `src/utils/`                         | Shared pure helpers (dates, money, formatting, view helpers).                                                                                                                                        |
| `src/db/migrations/`                 | Schema: a new numbered, idempotent file per change. **Never edit a shipped migration.**                                                                                                              |
| `src/views/`, `public/`              | EJS pages and partials; `public/js/app.js` is progressive enhancement only.                                                                                                                         |

ESLint enforces the SQL boundary: outside `src/models` and `src/db`, nothing imports `pg`, calls `.query()`, or takes the pool from `models/db.js` (controllers may use `withTransaction` and `PG_ERRORS` and pass the client to models).

## Data ownership and authorization

Every read, insert, update, delete, export, download, background job and integration call must be scoped to an owner the signed-in person may act for. A record id from a form, URL or query string is never proof of access: look the record up _through_ its owner. Details and the role matrix: [authorization-and-tenancy.md](docs/architecture/authorization-and-tenancy.md).

| Ownership                                  | Examples                                                                                                                                | Scope every query by                                                                                                                                          |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wedding-owned                              | guests, vendors, payments, budget, checklist, schedule, layout, files, decisions, invoices, appointments, sent questionnaires        | `wedding_id` of `req.wedding` (loaded by `loadActiveWedding`, membership re-checked every request); child rows through a parent of that wedding           |
| Account-owned                              | templates, message templates, questionnaires, service packages, leads, time entries and rates, personal calendar events, preferences | `user_id` of `req.session.user`                                                                                                                               |
| Vendor-member                              | a `vendor` member's own vendor page, files and proposals                                                                                | `wedding_id` and `wedding_members.vendor_id` (`ownVendorOnly` or a controller check); vendors are refused everywhere else                                    |
| Cross-wedding views                        | calendar, search, planner dashboard, payments due, reminder digests                                                                     | the person's memberships (`MY_WEDDINGS` in `models/calendar.js`), skipping `role = 'vendor'`; a change checks the role in _that_ wedding                     |
| Public links (no session)                  | RSVP, invite, inquiry form, calendar feed, published website, unsubscribe                                                               | the unguessable token, key, slug or signature only, rate-limited, `noindex`, and showing no more than the link is for                                         |

- Compare roles with `ROLE_RANK` (`middleware/wedding.js`); never test role strings for "can edit". Use the canonical helpers: `decisionPermissions`, `invoicePermissions`, `assignableRoles`, `planAccess`/`requireFeature`.
- A route that loads a wedding refuses vendors unless it is on the vendor allow-list; a route without `requireLogin` must be on the public-route list. Tests fail otherwise.
- Hiding a control in a view is not access control; the route guard and the scoped query are.
- Subscription state is written only from Stripe (verified webhook or a Checkout session read back by id), never from a form. Prices, plans and roles never come from the client.

## Engineering standards

- Reuse existing models, validators, services and partials. Do not duplicate business rules: money figures come only from `models/payments.js` and `summarizeInvoice` ([financial-calculations.md](docs/architecture/financial-calculations.md)); day-based rules use `todayIso()` in `APP_TIME_ZONE`, never `new Date()` or `CURRENT_DATE`.
- Use transactions for multi-step and financial changes, and let the database enforce uniqueness and integrity (constraints, `FOR UPDATE` locks); handle `PG_ERRORS` codes rather than pre-checking.
- Preserve the middleware order in `src/app.js`, CSP, CSRF and EJS escaping. Never interpolate input into SQL, shell commands, logs or URLs.
- Optional integrations (SMTP, Stripe, Google, Spotify, Unsplash) must fail gracefully when unconfigured or down.
- Justify any new dependency against what exists (maintenance, security, licence). Never commit secrets, `.env`, customer data or personal data.
- Keep the change focused. No unrelated refactors, renames or reformatting.

## Before you change anything: impact assessment

Before editing, write down (in the plan or PR description):

1. **Systems touched**, using the [feature impact matrix](docs/architecture/feature-impact-matrix.md): authorization, schema, billing and entitlements, money, notifications and jobs, navigation and preferences, localization, themes and layout, offline, integrations, reports and dashboards.
2. **What changes** and **what must stay the same** (persisted ids, role boundaries, totals, URLs, cached pages).
3. **Likely regressions** and the **verification** that will catch them (tests to add or run, manual checks).

## Views and translations

- Escape with `<%= %>`. Use `<%- %>` only for `include()` and the helpers in `utils/view-helpers.js`.
- Every form includes `partials/csrf-field`; forms in list pages also include `partials/return-to` so filters survive.
- No inline `<script>`, event handlers or `style=""` (CSP; tests check pages and templates). Styles go in `public/css/main.css` with its tokens; behaviour in `public/js/app.js`, and every feature works without it. Link assets with `asset()`.
- Accessibility: every input has a label, errors use `fieldState()` for `aria-invalid`/`aria-describedby`, icon-only or repeated buttons get an `aria-label` naming the item.
- Every user-facing string goes through `t()` with a key in **every** language file (`src/i18n/en.js`, `es.js`, `fr.js`, `pt.js` = Brazilian Portuguese). Stored values are translated with prefixed keys (``t(`rsvp.${guest.rsvp}`)``). `*word*` in a heading becomes `<em>`; translations contain no HTML.
- More: [frontend-and-accessibility.md](docs/architecture/frontend-and-accessibility.md).

## Testing and verification

- Derive tests from the acceptance criteria. Add a regression test for every confirmed bug. Unit tests for pure logic; integration tests (`tests/helpers/app.js`) for routes, sessions, CSRF, permissions, database behaviour, redirects and rendering. Assert the observable contract, not the implementation.
- Choose failure cases by risk, broadly for auth, permissions, money, migrations, time and offline work: signed out, wrong role, lapsed plan, vendor, another wedding's ids, tampered and duplicate submissions, boundary and Unicode input, database constraint and rollback, integration timeouts and missing configuration, midnight/DST/time zones, empty states, JavaScript off, phone width, all four languages.
- Never send real email, charge cards or call live services in tests (inject `send`, fake `fetch`). Never run tests or migrations against a production or shared database.
- Never skip, weaken or delete a test to get green. Report results exactly: what ran, what passed, what was not run and why.
- UI changes also get the README's manual verification checklist; record anything not verified.
- Workflows: `/feature-development`, `/security-audit`, `/qa-regression`, `/tester-triage` (`.claude/skills/`).
