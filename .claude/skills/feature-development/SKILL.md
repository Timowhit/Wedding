---
name: feature-development
description: Use when building a new Forever Planner feature or a substantial enhancement (new page, route, table, email, setting or calculation), from reading the code through tests, docs and the project records.
argument-hint: '[task ID or short description]'
---

# Feature development

Builds one feature end to end in this repository. CLAUDE.md holds the rules; this is the order of work. Task: $ARGUMENTS

## 1. Start from the current state

- `git status` and `git diff`: keep any uncommitted work that is not yours. Branch from the latest `main`.
- Find the task in `notes/actions.md` (or the request in `notes/notes.md`). If it has no ID and needs one, add it there (`CLD-`/`REQ-`, next free number, Status In Progress). Proposals and tester suggestions are not approval: confirm with the owner when a change alters pricing, permissions, data retention, legal text or external cost.
- Read the closest existing feature end to end (route → controller → validator → model → view → tests). Reuse its partials, validators and model patterns.

## 2. Define it

Write down, in the plan or PR description:

- The user and problem, the expected behaviour per role (owner, editor, client, viewer, vendor, lapsed planner, signed out), acceptance criteria and non-goals.
- **Impact assessment:** go through [feature-impact-matrix.md](../../../docs/architecture/feature-impact-matrix.md) and read the architecture document for every row you touch. List what changes, what must not change (persisted ids, totals, role boundaries, URLs, cached pages), likely regressions and how each will be verified.

## 3. Build it in the established layers

1. Migration (if any): new `src/db/migrations/NNN_name.sql`, next free number, idempotent, data-preserving. Never edit a shipped one.
2. Model: parameterized SQL scoped by `wedding_id` or `user_id`, explicit columns, `withTransaction` and row locks for multi-step or money changes, JSDoc.
3. Validator: pure, returns `{ values, data, errors }` with i18n keys; reuse `validators/common.js` (`parseMoney`, dates, lengths, choices).
4. Controller: validate → model/service → `setFlash` + redirect, or re-render with 400 and the values. No SQL.
5. Route: the right chain (`member`/`editor`/`owner`/`team`/`account`/`planner`/invoice chains); public routes need a token, a rate limit and an entry in `tests/unit/route-access.test.js`.
6. View: partials, `csrf-field`, `return-to` in list pages, labels and `fieldState()`, no inline script or style, works without JavaScript; progressive enhancement in `public/js/app.js`.
7. Strings: keys in `en`, `es`, `fr`, `pt`. Activity-log section in `ACTIVITY_SECTIONS` for a new wedding section. Navigation entry in `NAV_GROUPS` with a `needs` rule if it is a page.
8. Money uses `models/payments.js`/`summarizeInvoice`; dates use `todayIso()`; emails use `sendLoggedEmail`.

## 4. Test it

- Unit tests for validators and pure helpers; integration tests (`tests/helpers/app.js`) for the routes: happy path, each role boundary, another wedding's ids (expect 404/400 and nothing changed), tampered fields, duplicate submit, empty and boundary values, missing integration config.
- Run targeted tests while working, then `npm run check` with `TEST_DB_URL` pointing at a disposable database (`createdb forever_planner_test`). If no database is available, say the integration tests were NOT RUN.
- UI: run `npm run dev` and walk the flow at phone and desktop width, keyboard only, JavaScript off, and in another language; or record what was not checked.

## 5. Record it

- Update the architecture document(s) whose behaviour changed, in the same change. Keep CLAUDE.md for rules that apply everywhere.
- Finished and verified: move the task to `notes/archive.notes.md` (source, owner, final status, date, evidence, references, outcome). Follow-ups become new `CLD-` tasks. Owner-only steps become `ENG-` tasks.

## 6. Report

```
Result: what changed for users.
Implementation: key files; schema, config or API impact.
Verification: exact commands with PASS / FAIL / NOT RUN (and why).
Project records: tasks and docs updated, with statuses.
Remaining: risks, follow-ups, owner actions.
```
