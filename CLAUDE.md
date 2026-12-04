# Forever Planner: conventions

Server-rendered Express 5 + EJS + PostgreSQL app. Read README.md for setup, routes and the security model.

## Commands

- `npm run dev`: run locally (needs `.env`, see `.env.example`)
- `npm run migrate`: apply new migrations
- `npm run check`: lint + format check + tests. Must pass before a change is done.
- `npm run build:themes`: regenerate `public/css/themes.css` after editing `src/themes.js` (a test fails if it is stale; never edit the CSS file by hand).
- Integration tests need `TEST_DB_URL` pointing at a throwaway database (it is wiped).

## Code style

- ES modules with `.js` extensions on relative imports. 4-space indentation, single quotes, semicolons (Prettier enforces this).
- JSDoc on every exported model, validator, service, middleware and utility function: what it does, `@param`, `@returns`, and `@throws` for expected database errors.
- Named constants instead of magic numbers (limits, durations, PostgreSQL error codes via `PG_ERRORS`).
- Comments explain _why_, not what. No "FIX:" changelog comments: history belongs in git.
- `console.info/warn/error` only (ESLint blocks `console.log`).

## Layers

- `routes/index.js` is the single list of routes; every route states its access level (`account`, `planner`, `member`, `editor`, `owner`, `asker`/`answerer`). Settings pages use the `account` chain (`loadOptionalWedding`) so they work for a planner with no wedding yet.
- Roles: compare with `ROLE_RANK` in `middleware/wedding.js` (`client` ranks with `editor`); never test role strings for "can edit". Who asks and answers decisions comes from `decisionPermissions(wedding)` (it depends on `planner_managed`). Offer roles through `assignableRoles(wedding)`, so `client` only appears in planner weddings.
- Vendors: a `vendor` member is linked to one vendor (`wedding_members.vendor_id`) and is refused everywhere by default: the `member` chain includes `refuseVendor`, and only routes on the `team` chain (home, schedule, layout, appointments, their own vendor page and files, proposals and uploads for themselves) let them in, each limited to their own vendor (`ownVendorOnly` or a controller check). Queries across a person's weddings (calendar, search, planner pages, payments due) skip `role = 'vendor'`. A test fails if a route that loads a wedding neither refuses vendors nor is on its allowed list.
- Billing: planners pay through Stripe (`services/stripe.js`, REST via `fetchJson`; tests fake `fetch`). What a planner may do comes from `req.planAccess` (`planAccess()` in `utils/billing.js`): couples and unconfigured billing are never limited; a lapsed planner reads but changes nothing on the planner side (`requirePlannerWrite` on the `planner` chain, `applyPlanAccess` demotes them to viewer in planner weddings, and cross-wedding writes such as the calendar pass `plannerSideWrites`). Features above Solo go in `PLAN_FEATURES` and are checked with `requireFeature`. Subscription state is only written from Stripe (webhook or a Checkout session read back by id), never from a form. `/billing/webhook` is CSRF-exempt and gets the raw body for its signature.
- Legal pages: `/terms` and `/privacy` take the business name, contact email and governing law only from `legalDetails()` (`utils/legal.js`, `LEGAL_*` settings, placeholders until set); their sections are listed in `LEGAL_SECTIONS`. When their text changes in a way that matters, update `LEGAL_UPDATED_ON`.
- Reminders: `npm run reminders` builds each digest with `models/reminders.js` (same status rules as Payments due) and sends through an injectable `send`, so tests never send email. The CSRF-exempt routes are the signed `/reminders/unsubscribe` and `/billing/webhook`.
- Templates belong to a person, not a wedding: every query in `models/templates.js` is scoped by `user_id`, and stored items are re-checked with the normalisers in `validators/templates.js` before they are applied.
- Offline: the list of pages saved for offline lives in `public/sw.js` (`EVENT_PATHS`); only pages read on the day belong there. Forms on them carry `data-needs-connection` (disabled on a saved copy or offline), a form sent offline gets `/offline`, and a page loaded right after a change carries `?updated=1` so it is never served from or stored in the cache. Bump its `VERSION` when cached assets change meaning.
- Money: every vendor/budget figure comes from `models/payments.js` (status rule: Booked counts, Declined counts only what was paid). Don't sum amounts elsewhere. Day-based rules use `todayIso()` (`utils/today.js`, `APP_TIME_ZONE`), not `new Date()` or `CURRENT_DATE`.
- Themes: page palette comes from `resolveTheme({ user, wedding })`; palettes and modes are listed in `PALETTES`/`THEME_MODES` in `constants.js`. Custom colours (personal or a wedding's) are a key turned into AA-safe tokens by `customTokens()` and served at `/css/custom/<key>.css`; never put colours in `style=""` (use that stylesheet, or SVG `fill` attributes as `/colors` and `/layout` do).
- Calendar and search (`models/calendar.js`) start from the person's memberships (`MY_WEDDINGS`); never query another wedding by id alone. Archived weddings (`archived_at`) stay out of active lists, the calendar and reminders, but search finds them. Personal events (`calendar_events`) are scoped by `user_id`; an event added for a wedding is an appointment there, and changes made from the calendar check the role in _that_ wedding (`EDIT_ROLES` from `ROLE_RANK`) and set `req.wedding` to it so the activity log lands in the right place. The calendar feed (`/calendar/feed/<token>.ics`) carries titles, dates, times and places only: never notes, amounts or anything a viewer of the person's calendar page could not see.
- Files: stored in `wedding_files.data`; lists must never select `data` (see `FILE_COLUMNS` in `models/files.js`). New upload routes go in `UPLOAD_PATHS` (`middleware/csrf.js`) and use `parseUpload` + `verifyUploadCsrf` after the role check. Accept types only through `detectFileType`.
- Time tracking (`models/time.js`): entries belong to a planner (`user_id`) and only to weddings where they are not a vendor; the hourly rate is in `time_rates` (per planner and wedding). Nobody else sees them, and both stay after the planner leaves the wedding, so the work can still be billed.
- Leads (`models/leads.js`): a planner's own sales pipeline, scoped by `user_id` like time entries. Stages are `LEAD_STAGES` in `constants.js`; "booked" is never picked from a form (`LEAD_PICKABLE_STAGES`): only `bookLead` sets it, creating the client wedding in the same transaction (`createClientWedding` with its client). Deleting a lead never deletes its wedding. A booked lead whose wedding was deleted (`wedding_id` NULL) can change again. The public inquiry form (`/inquire/:key`, `users.inquiry_key`, shown while `inquiry_on`; turning it off keeps the key) only creates leads through `createFormLead`, which enforces `INQUIRY_DAILY_LIMIT`; a filled trap field (`isTrapped`) is thanked and never saved. It is in `RESUBMIT_PATHS` (`middleware/csrf.js`): a failed CSRF token reaches the controller as `req.csrfFailed`, which re-shows the form with what was typed and saves nothing.
- Library: message templates and questionnaires belong to a person (`user_id`), like templates; a questionnaire sent to a wedding is a copy in `wedding_questionnaires` (scoped by `wedding_id`). Stored questions go through `normaliseQuestions` before use; only decision answerers save answers.
- Invoices (`models/invoices.js`): only in planner weddings; `invoicePermissions(wedding)` decides who sees them (planner side and clients, plus a lapsed planner read-only) and who changes them (planner side, not clients), enforced by `requireInvoiceRight`. Every query is scoped by `wedding_id`; lines, installments and payments are reached through an invoice of that wedding. Totals, balances and overdue installments come only from `summarizeInvoice` (`utils/invoices.js`, whole cents), and numbers from `invoiceNumberLabel`. Invoices are issued in the name and number sequence of the wedding's planner owner (`findInvoiceIssuer`), even when an assistant writes them; numbers run per planner (`users.next_invoice_number`) and receipt numbers per invoice (`invoices.next_receipt_no`, never reused). `/activity` hides `invoices.*` entries from people who cannot see invoices. An invoice with payments is voided, never deleted; a void one only takes refunds. Service packages (`models/packages.js`) are a planner's own (`user_id`); an invoice copies a package into a line, so editing a package changes no invoice.
- Venue layout: a wedding has one or more rooms (`venue_rooms`; `findRooms` creates the first). A piece with `room_id` null is in the inventory, sized in feet; convert with `convertPiece` when it moves between units. Positions are piece centres in room units; every write goes through `clampToRoom` (and new pieces through `findFreeSpot`) in `validators/layout.js`. `public/js/app.js` repeats `clampToRoom` for dragging, so keep the two the same.
- Activity log: `middleware/activity.js` records a POST's success flash just before its redirect, for keys whose section is in `ACTIVITY_SECTIONS` (`constants.js`). A new wedding section adds its prefix there; a personal page (settings, templates, library, time) never does. Success keys that changed nothing go in `ACTIVITY_SKIPPED_KEYS`. Stored entries outlive their keys: a removed key or section shows as a plain "Something was changed", so renaming a logged key loses its wording in old entries.
- Controllers: validate -> call models/services -> render or redirect. No SQL. On success, `setFlash` then redirect (post/redirect/get). On validation errors, re-render the page with status 400 and the submitted values.
- Validators (`src/validators`) are pure and return `{ values, data, errors }`, where errors are `{ field, key, vars? }` and `key` is an i18n key.
- Models own all SQL: parameterized, scoped by `wedding_id`, explicit column lists (never `SELECT *` for users: it would load `password_hash`).
- Services wrap external APIs, use `fetchJson` (timeouts), and throw `ServiceError`. Never trust URLs from forms: look details up by id on the server.
- Schema changes: a new numbered, idempotent file in `src/db/migrations/`. Never edit a shipped migration.

## Views

- Link CSS and JS from `public/` through `asset('/css/main.css')` (`utils/assets.js`): it adds a hash of the file, so browsers and the offline worker never show a new page with an old stylesheet.
- Navigation lives in `partials/header.ejs` as groups (`<details data-dropdown>`); add a page to the group it belongs to.
- Escape with `<%= %>`. Use `<%- %>` only for `include()` and the helpers in `utils/view-helpers.js`.
- Every form includes `partials/csrf-field`. Forms in list pages also include `partials/return-to` so filters survive.
- No inline `<script>`, event handlers or `style=""` (the CSP blocks them, and tests check every page). Styles go in `public/css/main.css` using its tokens; behavior goes in `public/js/app.js`, and every feature must work without it.
- Hide controls a viewer cannot use (`canEdit`, `isOwner`), but the route guards are what enforce access.
- Accessibility: every input has a label, errors use `fieldState()` for `aria-invalid`/`aria-describedby`, icon-only or repeated buttons get an `aria-label` naming the item.

## Translations

- Every user-facing string goes through `t()` with a key in **every** language file: `src/i18n/en.js`, `es.js`, `fr.js` and `pt.js` (Brazilian Portuguese). Tests fail on missing, unused or mismatched keys, placeholders and `*emphasis*` marks.
- Values stored in the database (categories, statuses) are translated with prefixed keys, e.g. `t(\`rsvp.${guest.rsvp}\`)`.
- `*word*` in a heading string is rendered as `<em>`; translations must not contain HTML.
