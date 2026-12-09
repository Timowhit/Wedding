# Forever Planner — Engineering Contract

This file contains repository-wide rules that apply to every code change. Keep it concise and stable. Detailed system behavior and invariants belong in `docs/architecture/`; repeatable procedures belong in `.claude/skills/`. Read only the guidance relevant to the systems a task touches.

## Product and stack

Forever Planner is a server-rendered wedding-planning SaaS for planners and couples. It handles sensitive wedding, guest, vendor, schedule, financial, invitation and document data. Tenant isolation, authorization, financial correctness, privacy, accurate dates/times and event-day reliability are critical.

Established stack: Node.js 22.9+ (ES modules), Express 5, EJS, PostgreSQL through `pg`, PostgreSQL-backed sessions and a small progressive-enhancement script. Tests use `node:test`; ESLint, Prettier and GitHub Actions enforce quality. No frontend framework, bundler or TypeScript: do not introduce one without owner approval.

Preserve server-rendered core flows that work without JavaScript, responsive/mobile usability, accessibility, all four locales (English, Spanish, French and Brazilian Portuguese), graceful optional-integration failures and correct multi-wedding ownership/permissions.

## Source of truth and documentation map

Each kind of information has one canonical home. Link to it rather than copying its contents.

| Concern                                                                                         | Canonical location                           |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Rules applying to every code change                                                             | `CLAUDE.md` (this file)                      |
| System behavior, invariants and system-specific tests                                           | `docs/architecture/`                         |
| Systems likely affected by a feature/change                                                     | `docs/architecture/feature-impact-matrix.md` |
| What automated quality gates enforce                                                            | `docs/architecture/quality-gates.md`         |
| All open work, including owner-only actions (`ENG-`, `CLD-`, `SHR-`, `REQ-`)                    | `notes/actions.md` (only task tracker)       |
| Requests, plans, decisions and open questions (refer to task IDs; do not duplicate task status) | `notes/notes.md`                             |
| Unapproved proposals/specs/audits                                                               | `notes/future/`                              |
| QA findings (`QA-` IDs; Defect, Improvement, Enhancement)                                       | `notes/tester_findings.md`                   |
| Completed, superseded and retired work (append-only)                                            | `notes/archive.notes.md`                     |
| Reusable workflows                                                                              | `.claude/skills/`                            |

Owner-only work (Render settings, secrets/configuration, manual browser/device checks, legal review and business decisions) is tracked as an `ENG-` or `SHR-` task in `notes/actions.md`. Tell the owner what is needed; never claim or mark it complete on their behalf.

At task start, inspect `git status` and relevant diffs, read this file, then consult the canonical task record and only the architecture documents/code/tests relevant to the change. Do not read every note or architecture document by default. Use the feature-impact matrix to identify likely dependencies. Verify documentation against current code when behavior matters.

If instructions conflict, follow safety and the owner's explicit current instruction first, then current confirmed requirements/decisions, then implementation/schema/tests as evidence, then this contract and relevant architecture documentation, then active task records. Tester findings and future proposals are not approved requirements; archived material is historical context.

## Task records and status

- Task statuses: `Not Started`, `In Progress`, `Blocked`, `Needs Verification`, `Deferred`, `Ongoing`. Priority is P0–P2 or `Unprioritized`. Never invent an owner, priority or date. Keep IDs stable; never reuse one.
- Check a task against current code/evidence before changing its status. `Needs Verification` is valid; do not round it up to done.
- A PR that finishes a task moves it to the archive in the same change, with source, owner, final status, date, verification evidence, implementation references and outcome. If tests were not run, say so.
- Review follow-ups become new `CLD-` tasks (one objective per task, origin = PR number), not untracked prose in notes.
- A lasting change to system behavior updates its relevant architecture document in the same PR.
- Update only records affected by the work. Do not create duplicate trackers or records for trivial edits.
- Documents are Markdown and Prettier checks them.

## Commands and quality gates

- `npm run dev`: run locally (requires `.env`; see `.env.example`).
- `npm run migrate`: apply new migrations; verify the target environment first.
- `npm run check`: lint (including architecture rules), format check, shipped-migration check and test suite. Required before declaring engineering work complete.
- `npm run build:themes`: regenerate `public/css/themes.css` after editing `src/themes.js`. Never hand-edit generated theme CSS.
- Integration tests require `TEST_DB_URL` to point to a disposable database. Test files drop and recreate its `public` schema. The harness refuses a database whose name does not contain `test` unless `TEST_DB_DISPOSABLE=true`. Verify the target is disposable before running. Without `TEST_DB_URL`, integration tests are skipped; report that only unit tests ran.

## Code conventions and layers

- ES modules with `.js` extensions on relative imports. Four-space indentation, single quotes and semicolons (Prettier).
- Add JSDoc to every exported model, validator, service, middleware and utility function: purpose, `@param`, `@returns`, and `@throws` for expected database errors.
- Use named constants instead of magic numbers (limits, durations and PostgreSQL error codes via `PG_ERRORS`).
- Comments explain why, not what. Do not add `FIX:` changelog comments; history belongs in git.
- Use `console.info/warn/error` only (ESLint blocks `console.log`). Never log guest/payment data, tokens or secrets.

| Layer                   | Responsibility                                                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/routes/index.js`   | Single route list. Every route declares its access chain (`team`, `member`, `editor`, `owner`, `account`, `planner`, `asker`/`answerer`, `invoiceReader`/`invoiceManager`, or public).             |
| `src/middleware/`       | Session user, wedding loading and role checks, plan access, CSRF, uploads, rate limits and activity log.                                                                                           |
| `src/controllers/`      | Validate, call models/services, then render or redirect. No SQL. On success use `setFlash` then redirect (post/redirect/get). On validation errors re-render with status 400 and submitted values. |
| `src/validators/`       | Pure functions returning `{ values, data, errors }`; errors are `{ field, key, vars? }` with i18n keys. No database/network.                                                                       |
| `src/models/`           | All SQL: parameterized, owner-scoped, explicit column lists. Never `SELECT *` on `users` (it loads `password_hash`). Use `withTransaction` for multi-step writes.                                  |
| `src/services/`         | Third-party APIs through `fetchJson` (timeouts); normalize failures as `ServiceError`. Never trust URLs from forms; look details up by ID server-side.                                             |
| `src/utils/`            | Shared pure helpers (dates, money, formatting and view helpers).                                                                                                                                   |
| `src/db/migrations/`    | Schema changes: new numbered, idempotent migration per change. Never edit a shipped migration.                                                                                                     |
| `src/views/`, `public/` | EJS pages/partials; `public/js/app.js` is progressive enhancement only.                                                                                                                            |

ESLint enforces the SQL boundary: outside `src/models` and `src/db`, nothing imports `pg`, calls `.query()` or takes the pool from `models/db.js`. Controllers may use `withTransaction` and `PG_ERRORS` and pass the client to models.

## Data ownership and authorization

Every read, insert, update, delete, export, download, background job and integration call must be scoped to an owner the signed-in person may act for. An ID from a form, URL or query string is never proof of access: resolve records through their authorized owner. See `docs/architecture/authorization-and-tenancy.md` for the full role matrix and details.

| Ownership                 | Examples                                                                                                                         | Required scope                                                                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wedding-owned             | Guests, vendors, payments, budget, checklist, schedule, layout, files, decisions, invoices, appointments, sent questionnaires    | `wedding_id` from `req.wedding` (loaded by `loadActiveWedding`, membership re-checked each request); child rows through a parent belonging to that wedding |
| Account-owned             | Templates, message templates, questionnaires, service packages, leads, time entries/rates, personal calendar events, preferences | `user_id` from `req.session.user`                                                                                                                          |
| Vendor-member             | Vendor's own vendor page, files and proposals                                                                                    | `wedding_id` and `wedding_members.vendor_id` (`ownVendorOnly` or controller check); vendors are denied elsewhere                                           |
| Cross-wedding views       | Calendar, search, planner dashboard, payments due, reminder digests                                                              | The person's memberships (`MY_WEDDINGS` in `models/calendar.js`), excluding `role = 'vendor'`; check the role in each wedding for changes                  |
| Public links (no session) | RSVP, invite, inquiry form, calendar feed, published website, unsubscribe                                                        | Unguessable token/key/slug/signature, rate-limited, `noindex`, and reveal only the information intended for that link                                      |

- Compare roles with `ROLE_RANK` (`middleware/wedding.js`); never infer edit access from ad-hoc role-string checks. Use canonical helpers: `decisionPermissions`, `invoicePermissions`, `assignableRoles`, `planAccess`/`requireFeature`.
- A route loading a wedding refuses vendors unless it is on the vendor allow-list. A route without `requireLogin` must be on the public-route list. Tests enforce these boundaries.
- Hiding a control in a view is not access control; enforce authorization in route guards and scoped queries.
- Subscription state is written only from Stripe (verified webhook or a Checkout session read back by ID), never from a form. Prices, plans and roles never come from the client.

## Engineering invariants

- Reuse existing models, validators, services and partials. Do not duplicate business rules. Money figures come only from `models/payments.js` and `summarizeInvoice` (see `docs/architecture/financial-calculations.md`); day-based rules use `todayIso()` in `APP_TIME_ZONE`, never `new Date()` or `CURRENT_DATE`.
- Use transactions for multi-step/financial changes and database constraints/locks for integrity and concurrency (`FOR UPDATE` where appropriate). Handle `PG_ERRORS` codes rather than relying on race-prone pre-checks.
- Preserve middleware order in `src/app.js`, CSP, CSRF and EJS escaping. Never interpolate input into SQL, shell commands, logs or URLs.
- Optional integrations (SMTP, Stripe, Google, Spotify, Unsplash) must fail gracefully when unconfigured or unavailable.
- Justify new dependencies against existing capabilities, maintenance, security and licence costs. Never commit secrets, `.env`, customer data or personal data.
- Keep changes focused. No unrelated refactors, renames or reformatting.

## Change impact assessment

Before editing, use `docs/architecture/feature-impact-matrix.md` to identify affected systems. In the plan or PR description, briefly state:

1. Systems touched (for example authorization, schema, billing/entitlements, money, notifications/jobs, navigation/preferences, localization, themes/layout, offline, integrations, reports/dashboards).
2. What changes and what must remain unchanged (persisted IDs, role boundaries, totals, URLs and cached pages).
3. Likely regressions and the tests/manual checks that will detect them.

Scale the assessment to the change: a small isolated fix needs a short note, not a lengthy design exercise.

## Views, accessibility and translations

- Escape output with `<%= %>`. Use `<%- %>` only for `include()` and approved helpers in `utils/view-helpers.js`.
- Every form includes `partials/csrf-field`; list-page forms also include `partials/return-to` so filters survive.
- No inline `<script>`, event handlers or `style=""` (CSP/tests enforce this). Styles belong in `public/css/main.css` using existing tokens; behavior belongs in `public/js/app.js` and every core feature must work without it. Link assets with `asset()`.
- Every input has a label; errors use `fieldState()` for `aria-invalid`/`aria-describedby`; icon-only or repeated buttons have an `aria-label` that identifies the item.
- Every user-facing string uses `t()` with a key in every language file: `src/i18n/en.js`, `es.js`, `fr.js`, `pt.js` (Brazilian Portuguese). Stored values use prefixed translation keys (for example `t(\`rsvp.${guest.rsvp}\`)`). `_word_`in a heading becomes`<em>`; translations contain no HTML.
- For relevant UI changes, check responsive behavior, keyboard/focus, contrast/themes, reduced motion, touch targets, empty/success/error states, validation value retention, destructive confirmations, JS-disabled fallback and all four locales. See `docs/architecture/frontend-and-accessibility.md`.

## Testing and verification

- Derive tests from acceptance criteria. Add a regression test for each confirmed bug. Use unit tests for pure logic and integration tests (`tests/helpers/app.js`) for routes, sessions, CSRF, permissions, database behavior, redirects and rendering. Assert observable behavior, not implementation details.
- Select failure cases by risk; use broad coverage for authentication, authorization, tenant isolation, money, migrations, time calculations and offline/event-day workflows. Consider signed-out/wrong-role/lapsed-plan/vendor/cross-wedding access, tampered/duplicate submissions, malformed/boundary/Unicode input, database rollback/concurrency, integration failures, midnight/DST/timezones, empty states, JS disabled, mobile and all languages.
- Never send real email, charge cards or call live services in tests; inject/fake external effects.
- Never skip, weaken or delete tests to get green. Report exactly what ran, passed, failed and was not run (with reason).
- UI changes also use the README manual-verification checklist; record anything not verified.
- Run `npm run check` before declaring engineering work complete.

## Reusable workflows

Use a skill only when its trigger matches; do not load skills speculatively or stack overlapping workflows:

- `/context-efficiency` — multi-step work; avoid duplicate reads, noisy output and redundant calls.
- `/delegate-reading` — genuinely broad, read-heavy repository investigations.
- `/session-token-hygiene` — explicit session/context/usage questions and handoffs.
- `/mcp-output-token-discipline` — MCP configuration or noisy tool-output questions.
- `/feature-development` — end-to-end feature implementation.
- `/security-audit` — security review.
- `/qa-regression` — test/verification work.
- `/tester-triage` — tester/customer feedback.

Do not invoke multiple workflow skills for the same task unless their scopes are distinct. The task workflow owns execution; efficiency skills provide only the relevant operating tactics.

## Completion standard

A change is complete only when its acceptance criteria are met, relevant verification is performed, the final diff is reviewed and affected canonical records/documentation are updated.

Report concisely:

- Result and user-visible outcome.
- Key files/areas and schema/config/API impact.
- Exact tests/commands and results, including anything not run and why.
- Task/architecture/QA records updated, or why none were needed.
- Remaining risks, blockers and owner-only actions.

Never claim tests, deployment or external changes occurred unless verified. Leave the repository coherent for the next contributor/session.
