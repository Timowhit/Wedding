# Architecture documentation

How Forever Planner's systems work, their invariants, the mistakes to avoid and the tests that guard them. The rules for every change are in [CLAUDE.md](../../CLAUDE.md); setup, routes and deployment are in the [README](../../README.md). These documents describe the code as it is: when the code changes, the document changes in the same pull request.

| Document                                                               | Read it when you change                                                                   |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [feature-impact-matrix.md](feature-impact-matrix.md)                   | anything: which other systems to check                                                    |
| [authorization-and-tenancy.md](authorization-and-tenancy.md)           | routes, roles, vendors, account-owned data, cross-wedding views, public links, files      |
| [database-and-migrations.md](database-and-migrations.md)               | SQL, schema, transactions, constraints, the test database                                 |
| [billing-and-entitlements.md](billing-and-entitlements.md)             | plans, trials, Stripe, planner read-only mode, the founding offer                         |
| [financial-calculations.md](financial-calculations.md)                 | vendor payments, budget, invoices, anything that shows an amount                          |
| [offline-and-caching.md](offline-and-caching.md)                       | event-day pages, the service worker, cache headers, assets                                |
| [integrations-and-notifications.md](integrations-and-notifications.md) | third-party APIs, email, reminder and notice jobs, calendar files, the activity log       |
| [dates-and-time-zones.md](dates-and-time-zones.md)                     | "today", a wedding's time zone, calendar export times, day-based rules                    |
| [frontend-and-accessibility.md](frontend-and-accessibility.md)         | views, CSP, navigation, Settings, themes, venue layout, translations, SEO and legal pages |
| [quality-gates.md](quality-gates.md)                                   | lint, tests, CI, the migration check, Claude Code hooks                                   |

Each system document follows the same outline: purpose and scope, components and files, current implementation, rules and invariants, dependencies, common mistakes, failure scenarios, tests and verification, related documentation.

## Maintaining these documents

- A rule is written once. CLAUDE.md states the rules that apply everywhere and links here; a system document holds the detail; skills in `.claude/skills/` hold workflows and link here instead of repeating rules.
- Name real files, functions and constants, and check them against the code when you edit a document. Do not describe planned behaviour as built: link the `CLD-`/`REQ-` task in [notes/actions.md](../../notes/actions.md) instead.
- Last checked against the code: 2026-12-05 (main at `556b17a` plus this change).
