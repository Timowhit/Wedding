---
name: qa-regression
description: Use when asked to test or verify Forever Planner functionality - a new feature, a fixed bug, a release, or a tester-reported area - with acceptance, negative, boundary, permission, cross-tenant, failure and UI checks reported as PASS, FAIL, BLOCKED or NOT RUN.
argument-hint: '[feature, task ID, PR or area]'
---

# QA regression

Target: $ARGUMENTS. Never run tests against a production or shared database; never send real email or call live services.

## 1. Set up

- `git status`; note the commit under test (`git rev-parse --short HEAD`).
- Database: a disposable PostgreSQL database whose name contains `test` (`createdb forever_planner_test`; `TEST_DB_URL=postgresql://…/forever_planner_test`). In a cloud container: `service postgresql start`, create the database and a role with a password, and connect over TCP. Without one, integration tests are NOT RUN; say so.
- Find the acceptance criteria (task in `notes/actions.md`, finding in `notes/tester_findings.md`, PR description). If there are none, write the ones you will test and mark them as your assumption.
- Use [feature-impact-matrix.md](../../../docs/architecture/feature-impact-matrix.md) to pick the neighbouring systems to regress.

## 2. Build the test plan

For each acceptance criterion, choose cases by risk:

| Kind                | Examples in this app                                                                                                                                       |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Happy path          | the flow as each relevant role                                                                                                                             |
| Negative            | missing fields, invalid email/date/money, wrong option values                                                                                              |
| Boundary            | max lengths, `MONEY_MAX`, zero and one cent, limits such as `MAX_INVOICE_LINES`, 00:00 and 23:59, overnight items, DST change days                         |
| Permissions         | signed out, viewer, client vs editor, vendor (404), owner-only actions, lapsed planner (read-only), Solo vs Professional features                          |
| Cross-tenant        | another wedding's or planner's ids in URLs and hidden fields: expect 404/400 and nothing changed                                                           |
| Duplicate and stale | double submit, Back then resubmit, expired CSRF token (403 or re-shown form), stale tab after a delete                                                     |
| Database failure    | constraint violations shown as form errors; rollback leaves no partial rows                                                                                |
| Integration failure | SMTP/Stripe/Spotify/Unsplash unconfigured or timing out (faked `fetch`, `setEmailTransport`)                                                               |
| Offline             | event-day pages saved and marked, forms disabled, tick queue replays, wedding switch clears copies                                                         |
| UI                  | phone ~390 px and desktop, keyboard only, visible focus, JavaScript off, 200 % zoom, light/dark/custom theme, all four languages, no console or CSP errors |

## 3. Execute

- Automated first: targeted files with `node --test tests/…`, then `npm run check`. Add missing regression tests for confirmed defects (fail before the fix, pass after).
- Manual checks with `npm run dev` (or the `run` skill / Playwright with Chromium) for UI items. Record the browser and viewport.
- Re-run only what failed while fixing; run the full suite once at the end.

## 4. Report

```
Target: … at commit …   Environment: Node …, PostgreSQL …, browser …
| # | Case | Result | Evidence |
| 1 | Viewer cannot add a guest | PASS | tests/integration/collaboration.test.js "…" |
| 2 | … | FAIL | steps, expected, actual |
| 3 | … | BLOCKED | what blocked it |
| 4 | … | NOT RUN | why |
Defects: reproducible steps, expected vs actual, severity (P0–P3), suggested regression test.
Totals: n PASS, n FAIL, n BLOCKED, n NOT RUN.
```

Never report a subset as "all tests passed". Record defects as `CLD-` tasks (or under the existing task/finding) in `notes/actions.md`, and confirmed tester findings in `notes/tester_findings.md`.
