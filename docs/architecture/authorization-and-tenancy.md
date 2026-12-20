# Authorization and tenancy

## 1. Purpose and scope

How Forever Planner decides who may read or change which data: sessions, route access chains, wedding roles, vendor members, account-owned records, cross-wedding views, public links, files, and deleting or leaving a wedding. Billing limits on planners are in [billing-and-entitlements.md](billing-and-entitlements.md); this document covers how they plug into roles.

## 2. Components and files

| Concern                      | Where                                                                                                                                                                                                                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route list and access chains | `src/routes/index.js` (`team`, `member`, `editor`, `owner`, `account`, `planner`, `billingPage`, `asker`, `answerer`, `invoiceReader`, `invoiceManager`)                                                                                                                     |
| Session user                 | `src/middleware/auth.js` (`refreshSessionUser`, `setCurrentUser`, `requireLogin`, `requirePlanner`, `requireRealAccount`)                                                                                                                                                    |
| Wedding loading and roles    | `src/middleware/wedding.js` (`ROLE_RANK`, `loadActiveWedding`, `loadOptionalWedding`, `requireEditor`, `requireOwner`, `refuseVendor`, `ownVendorOnly`, `requireEditorOrVendor`, `decisionPermissions`, `invoicePermissions`, `requireDecisionRight`, `requireInvoiceRight`) |
| Plan access                  | `src/middleware/billing.js`, `src/utils/billing.js`                                                                                                                                                                                                                          |
| Membership queries           | `src/models/weddings.js` (`findWeddingsForUser`, `findWeddingForMember`, `assignableRoles`, `deleteWedding`)                                                                                                                                                                 |
| Cross-wedding queries        | `src/models/calendar.js` (`MY_WEDDINGS`), `src/models/planner.js`, `src/models/reminders.js`                                                                                                                                                                                 |
| Public-link resources        | `src/models/rsvp.js`, `src/models/invites.js`, `src/controllers/inquiry.js`, `src/controllers/calendar-events.js`, `src/controllers/websites.js`, `src/utils/unsubscribe.js`                                                                                                 |
| Files                        | `src/models/files.js`, `src/controllers/files.js`, `src/middleware/upload.js`, `src/utils/file-types.js`                                                                                                                                                                     |
| Rate limits                  | `src/middleware/rateLimit.js`                                                                                                                                                                                                                                                |

## 3. Current implementation and data flow

### Request flow

`src/app.js` runs, in order: helmet (CSP) → static files → body parser → session (`connect-pg-simple`, cookie `fp.sid`, 8 h rolling) → `refreshSessionUser` (re-reads the user every request) → `setLanguage` → locals → `setCurrentUser` → `exposePlanAccess` → `csrfProtection` → `logActivity` → router. The route's chain then runs, for example `member = [requireLogin, loadActiveWedding, refuseVendor]`.

`loadActiveWedding` reads the person's memberships (`findWeddingsForUser`), keeps the session's `activeWeddingId` only if they are still a member, and exposes `req.wedding` with the member's **current** role (after `applyPlanAccess`). Removing a member or deleting an account therefore takes effect on the next request. Settings pages use the `account` chain (`loadOptionalWedding`) so they work for a planner with no wedding yet.

### Roles

`ROLE_RANK = { vendor: 0, viewer: 1, client: 2, editor: 2, owner: 3 }`. Compare ranks; never test role strings for "can edit". `client` (the couple in a planner wedding) ranks with `editor`. Offer roles through `assignableRoles(wedding)`, so `client` only appears in planner weddings. Who asks and answers decisions comes from `decisionPermissions(wedding)`, which depends on `weddings.planner_managed`; who sees and manages invoices from `invoicePermissions(wedding)`.

| Capability                                                                         | owner                                                                                                    | editor | client | viewer | vendor                           |
| ---------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------ | ------ | ------ | -------------------------------- |
| Read wedding pages (`member` chain)                                                | yes                                                                                                      | yes    | yes    | yes    | no (404)                         |
| Change planning data (`editor` chain)                                              | yes                                                                                                      | yes    | yes    | no     | no                               |
| Wedding details, date, archive, delete, invites, members, handover (`owner` chain) | yes                                                                                                      | no     | no     | no     | no                               |
| Ask decisions / send questionnaires (`asker`)                                      | see `decisionPermissions`: planner side in planner weddings; owner and editors in a couple's own wedding |
| Answer decisions / questionnaires (`answerer`)                                     | clients in planner weddings; owner and editors in a couple's own wedding                                 |
| See invoices (`invoiceReader`)                                                     | planner weddings only: planner side, clients, and a lapsed planner (read-only)                           |
| Manage invoices (`invoiceManager`)                                                 | planner side only (owner and editors, not clients)                                                       |
| Event-day pages, own vendor page, own files and proposals, leave (`team` chain)    | yes                                                                                                      | yes    | yes    | yes    | yes, limited to their own vendor |

A planner whose plan lapsed is demoted to `viewer` (with `planLapsed: true`) in planner weddings by `applyPlanAccess`, so every editor guard refuses them with the "read-only" message; the couple keeps full use.

Each rule is a named guard (`requireWeddingRole:editor`, `requireWeddingRole:owner`, `requireDecisionRight:ask` or `:answer`, `requireInvoiceRight:view` or `:manage`, `requireEditorOrVendor`) so the route table can be checked against this matrix. A wedding write with no rule at all can be made by any member, viewers included; the only one is `POST /settings/leave`. A route that needs a rule other than the plain `editor` chain is listed by hand in `PINNED_RULES` in `tests/integration/role-matrix.test.js`, so moving it to a weaker chain fails a test.

Nobody can be made owner, the owner's own role cannot change, only owners see invite tokens, and the owner cannot leave (`POST /settings/leave` is for other members).

### Vendors (deny by default)

A `vendor` member is linked to one vendor (`wedding_members.vendor_id`) and is refused everywhere by default: the `member` chain includes `refuseVendor` (404, as if the page did not exist). Only routes on the `team` chain let them in: home, schedule, day-of, layout, appointments and their `.ics`, their own vendor page and file downloads, proposals and uploads for themselves, and leaving. Each is limited to their own vendor (`ownVendorOnly` or a controller check). Queries across a person's weddings (calendar, search, planner pages, payments due, reminders) skip `role = 'vendor'`.

### Account-owned records

These belong to a person, not a wedding, and every query is scoped by `user_id`:

- **Templates** (`models/templates.js`): stored items are re-checked with the normalisers in `validators/templates.js` before they are applied. A planner's default whole-wedding template is `users.default_template_id`; new client weddings pick their template through `chosenWeddingTemplate` (no `template_id` field means the default, an empty one means none). Checklist items store what each task waits for by text (`waitsFor`), which is unique in a wedding; applying links tasks through `addDependenciesByText`, which skips links to missing tasks and any that would close a loop (CLD-072). A decision in a planner wedding may name a checklist template to apply when approved (`decisions.on_approve_template_id`, CLD-073): when chosen it must be in the asker's own library (or already on the decision), and at approval it is looked up again through `findAskerTemplate`, among the templates of the wedding's owner and editors only, so another account's template never reaches the wedding. The answer, the added tasks and `on_approve_applied_at` (set once, so it applies once) are one transaction: if adding the tasks fails, the answer is not saved.
- **Automations** (`models/automations.js`, REQ-090): a planner's own rules, scoped by `user_id`; the template a rule names is looked up through the same `user_id` when it is saved and again when it runs (`findRulesToRun` joins `templates` on the rule's owner and `kind = 'checklist'`). A rule acts on wedding data only in a `planner_managed` wedding where its owner is an `owner` or `editor` at the moment the trigger fires (never a client, viewer or vendor membership), and only while the owner's plan includes `automations` (`planAccess` + `hasFeature` on the owner's row, not the person making the change). The run history (`findRecentRuns`) shows only weddings the planner still owns or edits.
- **Library**: message templates and questionnaires belong to a person (`user_id`), like templates. A questionnaire sent to a wedding is a copy in `wedding_questionnaires` (scoped by `wedding_id`). Stored questions go through `normaliseQuestions` before use; only decision answerers save answers.
- **Service packages** (`models/packages.js`): a planner's own; an invoice copies a package into a line, so editing a package changes no invoice.
- **Time tracking** (`models/time.js`): entries belong to a planner (`user_id`) and only to weddings where they are not a vendor; the hourly rate is in `time_rates` (per planner and wedding). Nobody else sees them, and both stay after the planner leaves the wedding, so the work can still be billed.
- **Leads** (`models/leads.js`): a planner's own sales pipeline, scoped by `user_id`. Stages are `LEAD_STAGES` in `constants.js`; "booked" is never picked from a form (`LEAD_PICKABLE_STAGES`): only `bookLead` sets it, creating the client wedding in the same transaction (`createClientWedding` with its client). Deleting a lead never deletes its wedding. A booked lead whose wedding was deleted (`wedding_id` NULL) can change again. "Open wedding" is offered only while the planner is still a member of that wedding (`in_wedding` in `LEAD_COLUMNS`); the open route re-checks membership anyway.
- **Business view** (`/business`, `controllers/business.js`): read-only figures for the signed-in planner only, every query starting from `req.session.user.id`, never an id from the request. Revenue uses `findPlannerInvoices`: invoices of weddings where they are `owner` and `planner_managed` is true, archived weddings included (those invoices still happened); a wedding they only help on as an editor counts in their workload but not their revenue. Pipeline is their own leads; hours their own time entries. Capacity and weddings at risk use their non-vendor memberships of weddings that are not archived (`CURRENT_WEDDINGS` in `models/planner.js`); each at-risk wedding opens through `POST /planner/weddings/:id/open`, which re-checks membership. Couples get 404 (`requirePlanner`). Agency rollup (CLD-084, 2026-12-14, owner decision D2): an agency administrator's money section, weddings-ahead counts and month dropdowns add up every planner of the company they administer (`findAdministeredPlanners`, scoped by `ADMINISTERED`, never an id from the request), each invoice and wedding once. Each other planner appears only as totals: hours logged, hours available, percent used, invoiced, collected and their bandwidth verdict with its percentage. Their wedding names, per-wedding hours, time entries, leads and the inputs behind their verdict are never rendered; the controller builds another planner's row from totals only, and the business answer lists only summed hours. Hours by wedding and weddings in the month stay the administrator's own. A member planner sees only themselves; sales and weddings at risk are always the viewer's own. Tested in `tests/integration/business-month.test.js`.
- **Personal calendar events** (`calendar_events`): scoped by `user_id`.
- **Preferences** (`users.nav_prefs`, `users.settings_layout`, theme, reminders, `users.notify_kinds`): the signed-in user's row only.

### Planning companies

A planning company (Agency plan, CLD-018) groups planner accounts; it is **not** a tenant of wedding data. Being in a company gives no access to anyone's weddings, leads, time, templates or invoices: those stay scoped by wedding membership and `user_id` exactly as above, and no query joins `agency_members` to wedding data. A person is in at most one company (`UNIQUE (user_id)`), as its `admin` (exactly one, the payer) or a `planner`; compare with `AGENCY_ROLE_RANK`.

- Every company query in `models/agencies.js` starts from the signed-in person's own membership; no route takes a company id. Administrator actions are scoped to `(SELECT agency_id … WHERE user_id = $1 AND role = 'admin')` in SQL as well as guarded by `requireAgencyAdmin`, so another company's invite or member id changes nothing and answers 404.
- Routes: `/agency` on `billingPage` (reads and leaving work while lapsed); starting, renaming and inviting on the `planner` chain with `requireFeature('team')`; removing and withdrawing on `planner` + `requireAgencyAdmin`.
- Invites (`agency_invites`): 32 random bytes (base64url), single use, only for the invited address, 7 days, `inviteLimiter` on sending and accepting, `noindex`. The join page (`/agency/join/:token`, signed in) shows the company name to whoever holds the link, like a wedding invite; only a planner account with the invited email can accept, and only while it is in no company. Couples are told to become a planner first.
- Cost codes (REQ-095, `models/cost-codes.js`): a company's codes are the one company-owned record planners use. Every planner in the company can read and pick them (`agency_id = (SELECT agency_id … WHERE user_id = $1)`); only its administrator writes them (`/agency/codes…` routes with `requireAgencyAdmin`, and SQL scoped to the administered company; adding or editing also needs `requireFeature('team')`). Personal codes are account-owned (`user_id`). The personal routes (`/time/codes/:id…`) never reach a company code, and a code another person or company owns answers 404 or is refused when logging time.
- Decision D2 (2026-12-08): the administrator will see each planner's totals (revenue, pipeline, hours), never individual leads or time entries. Planners are told so before joining (join page and email) and on `/agency`. The totals page itself is CLD-018 release 3.
- Removing a planner or leaving keeps all of their records; the administrator cannot leave or be removed.

### Cross-wedding views

Calendar and search (`models/calendar.js`) start from the person's memberships (`MY_WEDDINGS`); never query another wedding by id alone. Archived weddings (`archived_at`) stay out of active lists, the calendar and reminders, but search finds them. An event added on the calendar for a wedding is an appointment there, and changes made from the calendar check the role in _that_ wedding (`EDIT_ROLES` from `ROLE_RANK`, `controllers/calendar.js`) and set `req.wedding` to it so the activity log lands in the right place. A lapsed planner's planner-side rows are filtered the same way as on the wedding's own pages (`plannerSideFilter`).

### Public links (no session)

| Resource                    | Key                                                                | Notes                                                                                                                                                                                                                                                                                                               |
| --------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/rsvp/:token`              | `guests.rsvp_token` (`randomBytes`, base64url)                     | Rate-limited (`rsvpViewLimiter`, `rsvpLimiter`); `noindex`, `private, no-store`                                                                                                                                                                                                                                     |
| `/invite/:token`            | `wedding_invites.token` (UUID)                                     | Email invites are single use and only for the invited email; share links reuse until expiry (7 days); accepting is one transaction. Links use `APP_URL`, never `Host`                                                                                                                                               |
| `/inquire/:key`             | `users.inquiry_key`, shown while `inquiry_on`                      | Turning it off keeps the key. Creates leads only through `createFormLead` (`INQUIRY_DAILY_LIMIT`); a filled trap field (`isTrapped`) is thanked and never saved. In `RESUBMIT_PATHS`: a failed CSRF token reaches the controller as `req.csrfFailed`, which re-shows the form with what was typed and saves nothing |
| `/calendar/feed/:token.ics` | `users.calendar_token` (32 random bytes), while `calendar_sync_on` | Carries titles, dates, times and places only: never notes, amounts or anything a viewer of the person's calendar page could not see                                                                                                                                                                                 |
| `/w/:slug`                  | wedding website slug, only once published                          | Like RSVP and the inquiry form, sets `res.locals.publicPage`, so the page sends no `X-FP-Wedding` header and a signed-in visitor's offline copies are kept                                                                                                                                                          |
| `/reminders/unsubscribe`    | `HMAC-SHA256(SESSION_SECRET, user id)`                             | CSRF-exempt (mail clients' one-click POST)                                                                                                                                                                                                                                                                          |
| `/billing/webhook`          | Stripe signature                                                   | CSRF-exempt, raw body                                                                                                                                                                                                                                                                                               |

Private public pages send `X-Robots-Tag: noindex` (see [frontend-and-accessibility.md](frontend-and-accessibility.md#search-engines-and-legal-pages)).

### Files

Files are stored in `wedding_files.data` (BYTEA); lists must never select `data` (`FILE_COLUMNS` in `models/files.js`). New upload routes go in `UPLOAD_PATHS` (`middleware/csrf.js`) and use `parseUpload` + `verifyUploadCsrf` **after** the role check. Accept types only through `detectFileType` (first bytes; no HTML or SVG). Downloads send the stored type with `nosniff`, `Content-Security-Policy: sandbox`, `private, no-store`, and `inline` only for images and PDFs. Limits: `MAX_FILE_MB`, `MAX_WEDDING_FILES_MB`, `MAX_USER_FILES_GB` in `constants.js`.

### Menu icons

Pictures a person uploads for their menu groups (Settings > Menu) are account-owned: `nav_icons` rows scoped by `user_id` in every query (`models/nav-icons.js`), shown only to their owner (`GET /settings/navigation/icons/:id`; anyone else's id is a 404), and deleted with the account. Uploads follow the file rules above (`UPLOAD_PATHS`, `parseUpload` + `verifyUploadCsrf`, trials must sign up first) but accept only PNG, JPEG, GIF and WebP (`NAV_ICON_TYPES`, never SVG), up to `NAV_ICON_MAX_KB` each and `NAV_ICON_LIMIT` per person, enforced again by the table's checks and an advisory lock. They are served with `nosniff`, `sandbox` and `private` caching (an id's picture never changes). The menu form accepts an uploaded icon only if it is one of the person's own; deleting one resets the groups that showed it in the same transaction.

### Deleting or leaving a wedding

Only its owner, after typing its name (`validateDeleteWedding`, case and spacing ignored; no JavaScript needed), through `deleteWedding`, which keeps any wedding with invoices or anyone's time entries (records kept for billing are never deleted; archive it instead) and locks the wedding row while it checks. Everything else in it goes with it (`ON DELETE CASCADE`; leads keep a NULL `wedding_id`). Other members leave with `POST /settings/leave`; the owner cannot leave.

## 4. Rules and invariants

1. Every model query on wedding data has `wedding_id = $n` from `req.wedding.id`; child rows are reached through a parent of that wedding (for example payments through a vendor of the wedding, invoice lines through an invoice of the wedding). A forged id from another wedding must change nothing and answer 404 or 400.
2. Account-owned data is scoped by `req.session.user.id`, never by an id from the form.
3. A new wedding route goes on a chain that includes `refuseVendor`, unless it is deliberately added to the vendor allow-list (and the test's `VENDOR_ROUTES`).
4. A new route without `requireLogin` must be added to the public-route list in `tests/unit/route-access.test.js` with a reason, and needs a rate limiter if it accepts input or reveals data by token.
5. Background jobs and integrations (reminders, calendar feed, Stripe webhook) apply the same scoping and role filters as the pages (`MY_WEDDINGS`, vendor exclusion, archived exclusion).
6. Hiding a control (`canEdit`, `isOwner`, `canManageInvoices`) is presentation only; the guard is the route chain plus the scoped query.
7. Redirect targets from input go through `isLocalPath` (no open redirects).

## 5. Dependencies and integration points

- Billing: `planAccess` feeds `applyPlanAccess` and `requirePlannerWrite`; see [billing-and-entitlements.md](billing-and-entitlements.md).
- Activity log: `/activity` hides `invoices.*` entries from people who cannot see invoices ([integrations-and-notifications.md](integrations-and-notifications.md#activity-log)).
- Offline: the `X-FP-Wedding` header lets the service worker drop saved pages on a wedding switch or sign-out ([offline-and-caching.md](offline-and-caching.md)).
- Navigation: `utils/nav.js` `needs` rules hide pages, but access rules always win over a person's menu choices.

## 6. Common mistakes

- Looking a record up by `id` alone (`WHERE id = $1`) then checking its wedding in the controller; scope it in the SQL instead.
- Adding a page on the `team` chain because a vendor "might" need it, without `ownVendorOnly`.
- Using the `account` chain for a wedding page (it does not refuse vendors and allows no wedding).
- Reading `req.body.wedding_id` or `req.body.user_id`.
- Selecting `data` from `wedding_files` in a list, or `SELECT *` from `users`.

## 7. Failure scenarios and recovery

- Member removed mid-session: the next request re-reads memberships and falls back to another wedding, `/planner` or `/welcome`.
- Plan lapses: planner-side writes redirect with `billing.readOnlyWedding`; nothing is deleted.
- Wrong role: editor and owner guards flash a message and redirect to the section's main page; invoice and vendor refusals answer 404.

## 8. Tests and verification

- `tests/unit/route-access.test.js`: every route without `requireLogin` is on the reviewed public list.
- `tests/integration/agency.test.js`: companies are Agency-only, invites work only for their address and once, seats hold under concurrent accepts, administrator actions stay with the administrator of that company, a company gives no access to a planner's weddings, leads or time, and cover ends at once on removal, leaving or a lapsed administrator plan.
- `tests/integration/vendor-role.test.js`: every route that loads a wedding refuses vendors unless allowed; account routes are a fixed reviewed list; cross-wedding vendor links are refused.
- `tests/integration/role-matrix.test.js` (CLD-046): every wedding route carries the rule this matrix gives it; an editor, a client and a viewer in a planner wedding are refused every action outside their role and change nothing; a couple never reaches planner-only routes; and a second planner, given the first planner's ids in every route parameter and in forged form fields, sees none of their data and changes nothing (a fingerprint of every row of the first planner's wedding, team and account). A new route with an `:id` parameter fails until its table is added to `PARAM_TABLES`, and a new table fails until the fingerprint knows how to scope it.
- `tests/integration/collaboration.test.js` (viewer, editor, client versus couple), `invoices.test.js`, `calendar.test.js`, `calendar-feed.test.js`, `files.test.js`, `rsvp.test.js`, `inquiry.test.js`, `wedding-delete.test.js`, `billing.test.js`.
- `tests/integration/schema-integrity.test.js`: the database refuses a vendor member, vendor invite, appointment vendor or guest hotel block from another wedding (migration `048_same_wedding_links.sql`), and every foreign key to `weddings` cascades or sets null.
- Run: `npm test` with `TEST_DB_URL` set; the `/security-audit` skill for a review.

## 9. Related documentation

[database-and-migrations.md](database-and-migrations.md) · [billing-and-entitlements.md](billing-and-entitlements.md) · [feature-impact-matrix.md](feature-impact-matrix.md) · README "Security Notes"
