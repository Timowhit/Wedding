# One core platform with industry editions

- **Status:** PROPOSED. Nothing in this document is approved, scheduled or implemented. It becomes work only when the owner approves it (section 8) and it gets task IDs in [actions.md](../actions.md).
- **Date:** 2026-12-08, checked against `main` at commit `32ea023`.
- **Source:** the owner asked in the project thread on 2026-12-08 when the build-out of "a central product with the industry add-ons" would start, and approved writing it up. Until now no note anywhere in the repository mentioned other products or industries; the recorded positioning is "the wedding management platform built for planners" ([notes.md](../notes.md) section 4).
- **Method:** counts below come from the code (migrations `000` to `047`, `src/routes/index.js`, `src/controllers/`, `src/i18n/en.js`). No code was changed and no tests were run.

## 1. The idea

One shared core platform (projects, clients, team roles, vendors and suppliers, money, schedules, tasks, files, approvals, billing) with an **edition** per industry on top: weddings first (today's product), then for example corporate events, trade shows, interior design and construction coordination. Each edition switches on its own modules and its own words ("wedding" becomes "event", "project" or "job"), but every edition runs on the same code, database, deployment and subscription system.

Not proposed: a separate app or fork per industry. That would multiply every fix, security review, migration and translation by the number of apps, which one owner and Claude cannot keep correct.

## 2. How wedding-shaped the code is today

| Measure                                     | Count                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Tables scoped by `wedding_id`               | 33 of about 47 (every planning table, plus `wedding_members`, `wedding_invites`, `email_log`) |
| Uses of `req.wedding` in `src/`             | 311                                                                                           |
| JavaScript files in `src/` naming "wedding" | 116                                                                                           |
| Routes in `src/routes/index.js`             | 259                                                                                           |
| Controllers                                 | 47                                                                                            |
| Lines in `src/i18n/en.js` (×4 languages)    | 2,450, with about 300 mentions of "wedding"                                                   |

Tenancy, roles and authorization are built around one wedding: `loadActiveWedding`, `ROLE_RANK` (owner, editor, client, viewer, vendor), the role-matrix and vendor-role tests, the cross-wedding views (`MY_WEDDINGS`), the offline day-of mode and the public links (RSVP, website, invite). See [authorization-and-tenancy.md](../../docs/architecture/authorization-and-tenancy.md).

The good news: the **structure** is already general. A wedding is a project with members, roles, money and a date; most modules never depend on anything only weddings have. The wedding-ness is mostly in names, words and a handful of modules.

## 3. What the core would share with the wedding product

| Core (any industry)                                                                                                                                         | Wedding edition only                                                                                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Accounts, sign-in, sessions, billing and plans, founding offer, themes, four languages                                                                      | Guests and RSVP links, meals and plus-ones                                                                |
| Projects with members and roles (owner, team, client, viewer, supplier), invites, activity log                                                              | Seating chart, gifts, hotel blocks                                                                        |
| Vendors (suppliers, subcontractors), contracts, payments, proposals and comparison                                                                          | Wedding website, music and DJ page, inspiration board                                                     |
| Budget, categories, what-if; invoices and receipts; leads and inquiry form; time tracking                                                                   | Wedding-specific templates, wrap-up wording, "celebrate" moments                                          |
| Checklist and templates, decisions (client approvals), questionnaires, files, appointments, calendar and feed, schedule, offline day-of mode, venue layout* | *Venue layout is core for events and trade shows (floor plans and booths), not for construction or design |

Roughly three quarters of today's pages would be core. That is the case for one platform: an edition is mostly configuration plus a few modules, not a new product.

## 4. Candidate industries

Fit is how much of the core an edition reuses as it is; ordered from closest to furthest.

| Industry                      | Reuses                                                                                                           | Would need (new modules)                                                                                                     | Fit       |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------- |
| **Corporate events**          | Almost everything: attendees (from guests), RSVP, schedule, day-of mode, venue layout, vendors, budget, invoices | Registration with ticket types, sessions and speakers, badges and check-in, sponsors; company clients with several approvers | Very high |
| **Trade shows**               | Venue layout (booth floor plans), vendors, schedule, budget, invoices, day-of mode                               | Exhibitor accounts and booth sales, exhibitor manuals and deadlines, lead capture at the stand                               | High      |
| **Interior design**           | Clients, decisions (approvals), proposals, invoices, budget, vendors, files, checklist, time tracking            | Product and finish selections per room, purchase orders and deliveries, markup on goods, install day                         | Medium    |
| **Construction coordination** | Vendors as subcontractors, schedule, checklist, files, payments, time                                            | Task dependencies (CLD-072), change orders, RFIs, inspections and permits, retainage, lien waivers, safety and compliance    | Low       |

Construction is the furthest and carries the most legal and liability weight (contracts, retainage, compliance); it should come last or be a partner integration rather than an edition. Corporate events is the natural first expansion because planners who run weddings often run corporate events too.

## 5. What has to change first

In order. Each step ships on its own, keeps the wedding product working exactly as today, and is useful even if no second edition is ever built.

1. **A project type on the existing table, not a rename.** Add an `edition` (or `kind`) column to `weddings` with default `'wedding'` in a new migration. Do not rename `weddings`, `wedding_id` or the 33 tables: a rename touches every query, every shipped migration's assumptions, every test and every stored id for no customer value. The code may call it a "project" in new code; the database keeps its names. ([database-and-migrations.md](../../docs/architecture/database-and-migrations.md): never edit a shipped migration.)
2. **A module registry.** One list (in `src/constants.js`, like `NAV_GROUPS` and `PLAN_FEATURES`) of which modules each edition has. Navigation, dashboards, search and the route guards read it; a module that is off for an edition returns 404, as a missing plan feature does today (`requireFeature`). Hiding a menu item is not access control (CLAUDE.md).
3. **Edition words.** A terminology layer in the translations: edition-specific keys (`term.project`, `term.client`, `term.attendee`) that the existing strings use, so "wedding" becomes "event" without copying 2,450 lines four times. This is the biggest single job and needs all four languages each time.
4. **Roles by edition.** Keep `ROLE_RANK` and its five roles (they are general already: owner, team member, client, viewer, supplier); only their labels change per edition. The role-matrix and vendor-role tests then run per edition.
5. **Branding and domain.** "Forever Planner" is a wedding name. A multi-industry company needs a neutral parent brand with edition names under it, before any marketing (SHR-001, own domain, comes first).
6. **The first non-wedding edition** (corporate events), with only the modules from section 4 it needs.

## 6. Rough effort

Measured in focused pull requests of the size this project already ships (each one tested, translated in four languages, recorded).

| Step                                   | Rough size                                                                 |
| -------------------------------------- | -------------------------------------------------------------------------- |
| 1. Project type column                 | 1 PR, small                                                                |
| 2. Module registry and guards          | 2 to 3 PRs, medium (every route and the role matrix)                       |
| 3. Edition words                       | 4 to 6 PRs, large (every page and email, four languages)                   |
| 4. Roles by edition                    | 1 to 2 PRs, small to medium                                                |
| 5. Neutral brand and domain            | Owner work (name, domain, legal) plus 1 to 2 PRs                           |
| 6. Corporate events edition, first cut | 6 to 10 PRs, large (registration, sessions, badges and check-in, sponsors) |
| Each later edition                     | 6 to 15 PRs, depending on fit (section 4)                                  |

Together, steps 1 to 6 are on the order of **15 to 25 pull requests**, roughly half as many as everything built between PR #9 and PR #60. Every later edition also adds a permanent cost: translations, QA and support for another audience.

## 7. Risks

- **Focus.** The advisor's guidance ([notes.md](../notes.md) section 2) is to validate that planners pay before building more, and the Priority 1 roadmap work (CLD-068 to CLD-074) and launch items (CLD-058 to CLD-060, ENG-007, ENG-008) are still open. An expansion started before that splits the product before it has proved itself.
- **Tenancy.** Steps 2 and 4 touch the route guards on all 259 routes; a mistake is a P0 cross-tenant leak. They need the `/security-audit` workflow and the role-matrix sweep extended per edition.
- **Translations.** Every edition multiplies the words to keep right in four languages.
- **Offline and event day.** Day-of mode is tuned for one wedding day; multi-day conferences and trade shows need it to cope with several days and many more people.
- **Pricing.** Plans and founding discounts (`PLAN_PRICES_USD`, `FOUNDING_TIERS`) are wedding-planner prices; other industries may need different prices, which is an owner decision.

## 8. Trigger to start and open owner decisions

**Suggested trigger:** start step 1 (a cheap, safe groundwork change) at any time, but start steps 2 to 6 only when **all** of these hold:

1. a set number of paying planners on the wedding product (suggested: **25**, with at least three months of retention), which shows the core is worth generalizing;
2. the launch items are done (CLD-058, CLD-059, CLD-060, ENG-007, ENG-008) and the Priority 1 roadmap (CLD-068 to CLD-074) is finished or deliberately paused;
3. there is demand evidence for the first edition, for example five planners or prospects who would pay for corporate events.

| ID  | Question                                                        | Suggested                                                       |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------- |
| M1  | Approve the direction: one core with editions, no separate apps | Yes                                                             |
| M2  | The paying-planner number that triggers the build-out           | 25 paying planners, three months of retention                   |
| M3  | Which edition comes first                                       | Corporate events                                                |
| M4  | Build step 1 (the project type column) now as groundwork        | Not yet: it is cheap but has no user value until step 2 follows |
| M5  | A neutral parent brand and domain before any other edition      | Yes, together with SHR-001                                      |

Once M1 and M2 are decided they go in [notes.md](../notes.md) "Important decisions", and this file stays the record of why.
