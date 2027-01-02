# Archive: completed and retired work

Permanent historical record for Forever Planner. Active work lives in [actions.md](actions.md), requests and decisions in [notes.md](notes.md), open QA findings in [tester_findings.md](tester_findings.md), and standing instructions in [CLAUDE.md](../CLAUDE.md) (at the repository root; it was `notes/CLAUDE.md` from commit `eb8a75b` until CLD-054).

## How to read this file

- **Owner**: who did the work. `Claude` built every item below unless stated; `Engineer` is the project owner.
- **Completed** dates are the commit date of the pull request in this repository's Git history (`git log`). Pull requests #9, #11, #12 and #14 are not in the local history (it holds 54 commits), so their dates are "Not recorded".
- **Evidence** is static: the route, model, validator, view or test named exists in the repository at commit `7a7ae6f`. **Tests were not executed during the audit that built this file** (no `node_modules`, no `TEST_DB_URL`; installing packages was out of scope). A test name is evidence that a check exists, not that it passed today.
- Where the claim is visual or needs a person (translation quality, how a page looks, a deployed service), the record says so and the item is archived on the strength of the code and the original note only.
- The original `notes.txt`, `tester_findings.txt` and `ACTIONS.md` are recoverable from Git at commit `7a7ae6f`.
- New records are added at the end of their section. Never rewrite an existing record; add a note under it.
- Records written before their pull request merged say "pending merge". All of them have merged; section 5 gives each record's pull request (notes audit, 2026-12-09).

## 1. Completed requests and features

### Navigation, shell and look

#### CLD-018: Agency-only features (companies, shared client weddings, team workload)

- **Source:** the owner's Agency plan card, 2026-12-08 ("Build Agency-only features now"), and the approved [agency teams plan](future/2026-12-08-agency-teams.md) with 5 planners per Agency subscription; decision D2 of the roadmap audit (the administrator sees totals only). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-21 (release 3, pending merge).
- **Release 1** (PR #98, 2026-12-09, migration `052_agencies.sql`): companies, email invites, `AGENCY_SEATS`, the administrator's Agency plan covering the team. Tests: `tests/integration/agency.test.js`.
- **Release 2** (PR #202, merged 2026-12-21, migration `067_shared_weddings.sql`): a planner wedding's owner adds a colleague from the company as a co-planner (editor, `wedding_members.agency_id`); leaving or removal ends those seats both ways (confirmed by the owner on a card, 2026-12-21). Tests: `tests/integration/shared-weddings.test.js`.
- **Release 3** (this pull request, no migration): the administrator's Team page `GET /agency/team` (`showTeam` in `controllers/business.js`, `teamRow` in `utils/business.js`, `views/agency-team.ejs`): per planner and for the company, weddings this month and in the next 12 months, overdue tasks, hours logged this month, invoiced and collected this month and this year, still owed, open leads and leads booked in the last 12 months; a shared wedding or invoice counts once in the company row. The D2 notice on `/leads`, `/time` and `/business` for a company's planners (`partials/agency-notice.ejs`), a link from `/agency`, and the pricing comparison's last "coming soon" row (`workload`) now follows `PLAN_FEATURES.team`. Also: the per-planner totals on the business view's month dropdowns (CLD-084).
- **Verification evidence:** `tests/integration/agency-team.test.js` (each row's figures, a shared wedding once, no lead, time note or wedding of a planner in the HTML, planner / other company / Professional / couple kept out, readable while lapsed, the notice where it should and should not be, four languages); `tests/unit/business.test.js` (`teamRow`), `tests/unit/billing.test.js` (no row is coming soon), `vendor-role.test.js` (route listed). `npm run check` results are in the pull request.
- **Not verified:** real phones (the Team table scrolls sideways at phone width, checked in Chromium).

#### CLD-098: Per-wedding time zone follow-ups

- **Source:** CLD-082 follow-ups. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-21.
- **Objective:** (1) choose the zone when creating a wedding; (2) views across weddings use each wedding's own "today"; (3) appointment times say the wedding's zone when the device's clock differs.
- **Implementation:** (1) and (3) done 2026-12-20 (branch `claude/cld-098-zone-follow-ups`). (2) done 2026-12-21 (branch `claude/cld-098-zone-today`): `zoneDays`/`zoneDayOf` in `src/utils/today.js` shift the app's day to each zone's day; `weddingDaySql` and `findMemberZoneDays` in `src/models/weddings.js`. The reminder digest (`findReminderDigest`: payments, tasks, appointments, hotels, holds, invoices), the planner dashboard (`findPlannerOverview`, `findPlannerWorkload`), payments due across weddings (`findPlannerPaymentsDue`, `countPlannerOverdue`) and the business view's weddings at risk (`findWeddingRiskCounts` returns each wedding's `today`; `overdueByWedding` and `weddingRisks` use it) count overdue and windows from the day where each wedding is. Months, the 30-day filter, revenue and when the reminder job runs stay on the app's day. [dates-and-time-zones.md](../docs/architecture/dates-and-time-zones.md) updated.
- **Verification:** new tests in `tests/integration/wedding-time-zone.test.js` (a Kiritimati wedding's items due on the app's today are overdue in the digest, payments due, risk counts, dashboard and workload; a wedding without a zone is unchanged) and `tests/unit/utils.test.js` (`zoneDays` across the date line and a month end, unknown zones). `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,343 of 1,343 passed.
- **Outcome:** closed.

#### CLD-058: Error monitoring before launch

- **Source:** owner 2026-12-07 (wanted before launch); alert channel decision D (2026-12-08). **Owner:** Claude. **Final status:** Completed by decision, no code. **Completed:** 2026-12-22.
- **Objective:** tell the owner about server errors and failed background jobs, without personal data, and choose the alert channel CLD-059 and CLD-078 reuse.
- **Outcome:** compared email through the app's own SMTP, the Sentry free plan and Render's notifications (decision card in the "Work through open actions in batches" thread). The owner chose Render's failure notifications only (owner decisions 2026-12-22, confirmed in the project chat): failed builds and deploys, unhealthy services, failed cron runs and disk use, by email or Slack, with no new dependency or account. Errors inside a running app stay in Render's logs, already free of row values and tokens (`logRequestError`). Turning the notifications on is ENG-013; CLD-059 and CLD-078 now point at it.
- **Verification:** none needed (no code change).

#### SHR-005: Founding Planner Program terms

- **Source:** advisor feedback (REQ-064). **Owner:** Engineer decided. **Final status:** Decided. **Completed:** 2026-12-22.
- **Outcome:** trial stays 14 days (2026-12-07). Program terms (owner decisions 2026-12-22, confirmed in the project chat): 30 days of Professional free for founding planners, plus a feedback channel. Building it is CLD-105.

#### CLD-050: Event email follow-ups

- **Source:** event emails follow-ups (owner decisions 2026-12-20 and 2026-12-22). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-22.
- **Objective:** buttons open the right wedding; billing emails say why they arrive; owners and editors can browse sent emails; and, because one email per RSVP is a lot for a large wedding, a daily RSVP summary each person can choose (every RSVP email stays the default, owner decision 2026-12-22).
- **Implementation:** links, billing footer and the Sent emails page done 2026-12-20 (see `docs/architecture/integrations-and-notifications.md`; tests in `tests/integration/sent-emails.test.js`). Daily summary done 2026-12-22 (branch `claude/cld-050-rsvp-digest`): migration `068_rsvp_digest.sql` adds `users.rsvp_email_mode` (`each`/`daily`, default `each`) and `users.rsvp_digest_sent_at`; Settings > Notifications offers the choice (`rsvp_mode`, auto-saved); `findRsvpRecipients` leaves out people on the summary; `findRsvpDigests`/`markRsvpDigestSent` in `src/models/notifications.js` and `runRsvpDigests` in `src/services/notifications.js`, run by `scripts/send-reminders.js`.
- **Verification:** new tests in `tests/integration/email-notifications.test.js` (default and form; no per-answer email on the summary; one summary with plus-one and the wedding button, nothing on a second run; answers from before a switch not repeated; a failed send retried; archived weddings left out; two weddings in one summary) and `tests/integration/settings-autosave.test.js` (the choice auto-saves). `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL, after merging main: 1,366 of 1,366 passed.

#### CLD-051: Booked-vendor tasks follow-ups

- **Source:** REQ-077 follow-ups; the last point approved as an editable default (owner decisions 2026-12-22, version W2 of the [planner automations spec](future/2026-12-09-planner-automations.md) for this point). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-22.
- **Objective:** link the tasks to their vendor, add them in the vendor change's transaction and skip a deposit already paid (done 2026-12-20); then let a planner turn the automatic tasks off or change their wording and days.
- **Implementation:** done 2026-12-22 (branch `claude/cld-051-editable-tasks`): migration `069_vendor_task_prefs.sql` adds `users.vendor_task_prefs`; a Settings card "Tasks for booked vendors" (`src/views/settings/vendorTasks.ejs`, `POST /settings/vendor-tasks`, explicit Save because the tasks land on checklists other members see) with a box, wording (`{name}` for the vendor) and days per task; `validateVendorTaskPrefs` (`src/validators/vendor-tasks.js`); `vendorTaskSettings` and `bookedVendorTasks` in `src/utils/vendor-tasks.js`; `findWeddingVendorTaskPrefs` in `src/models/users.js` picks the booker's own choices when they own the wedding, otherwise its first owner's. Open to everyone but vendors (couples planning alone too), not only paid plans. [financial-calculations.md](../docs/architecture/financial-calculations.md) and [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md) updated.
- **Verification:** new tests in `tests/unit/vendor-tasks.test.js` (own version, fallbacks, the form's validator) and `tests/integration/vendor-tasks.test.js` (the card, a refused day count keeps what was typed, booking follows the owner's version, an editor booking gets the owner's version). `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,364 passed and 3 failed (the Settings arrangement and vendor route lists did not know the new card and route); after adding them, `tests/integration/settings-layout.test.js` and `tests/integration/vendor-role.test.js` passed (29 of 29).
- **Outcome:** closed.

#### CLD-078: Pre-deploy check and post-deploy smoke test

- **Source:** [automation proposals](future/2026-12-08-automation-proposals.md) section 6 (A4), approved 2026-12-08 (decision B; decision C: migrations were run by hand, so the check also runs them). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-24.
- **Objective:** stop a release that lacks a required setting, cannot reach the database or fails a migration; report optional integrations that are off without printing values; check the live site's public pages after a deploy without signing in or writing.
- **Implementation:** `npm run predeploy` (`scripts/predeploy.js`, `runPredeploy` in `src/db/predeploy.js`): the app's own `readConfig`, `SELECT 1` (error code only), `migrate()`, then each optional integration on or off. `npm run smoke` (`scripts/smoke-test.js`, `runSmoke` in `src/utils/smoke.js`) GETs `/`, `/login`, `/robots.txt` and `/sitemap.xml` with no cookies and fails on anything but a 200 with a Content-Security-Policy header; `.github/workflows/smoke.yml` runs it daily and on demand against the repository variable `SMOKE_URL`, and passes without checking until that is set. Owner steps: ENG-015 (and the Pre-Deploy Command under ENG-008).
- **Verification:** `tests/unit/predeploy.test.js` (settings, database refusal without printing the address, failed migration, no values printed) and `tests/integration/smoke.test.js` (the rules, a page that does not answer, GET only without cookies, every smoke page passes on a fresh app); the predeploy script was also run against a local test database. `npm run check` results are in the pull requests.
- **Not verified:** a real Render deploy with the Pre-Deploy Command, and the workflow against the live site (both wait on ENG-015).
- **Outcome:** closed.

#### CLD-035: Invoices: taxes, discounts and currencies other than USD

- **Source:** planned 2026-12-20 when the owner asked to start planning ([Stripe Tax and Connect plan](future/2026-12-20-stripe-tax-and-connect.md) section 3); owner decision X1 (2026-12-22): each planner sets a default invoice currency that new invoices copy. Refs: REQ-067. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-24.
- **Implementation:**
  - **Currency:** done 2026-12-22 (branch `claude/cld-035-invoice-currency`, migration 070). The default currency is on Settings > Your business and is copied onto each new invoice. The business view and Team page add up only the viewer's currency.
  - **Discount:** done 2026-12-24 (branch `claude/cld-035-invoice-discount`, migration 071). One per invoice, an amount or a percentage of the subtotal.
  - **Taxes:** done 2026-12-24 (branch `claude/cld-035-invoice-tax`, migration 072). Named rates in the planner's Library (`tax_rates`). A line copies a rate's name and rate when it is added. Tax is worked out per line on what is left after the line's share of the discount, in whole cents, rounded half up. Totals show the subtotal, the discount, each tax and the total.
  - **Shared rules:** all of it is worked out in `summarizeInvoice`; see `docs/architecture/financial-calculations.md`. Existing invoices have no discount or tax, so their totals stay the same.
- **Verification:**
  - `tests/unit/invoices.test.js`: rounding, the discount cap, sharing a discount over lines, the form validators.
  - `tests/unit/utils.test.js`: `formatPercent`.
  - `tests/integration/invoices.test.js`: page, print copy and couple view; validation keeps what was typed; another planner's rate and a deleted rate are refused; couples are refused; a void invoice keeps its discount.
  - The route matrix and cross-planner isolation in `tests/integration/role-matrix.test.js`.
  - `npm run check` passed.
  - Not run: a manual browser check of the new panels.
- **Owner action:** run `npm run migrate` after merging (migrations 071 and 072).

#### REQ-092 (remaining duplicates): One Emails card; the wedding date changed in Settings only

- **Source:** the owner in the project chat, 2026-12-09 ("eliminating duplicate features"); the colours part is archived above as "REQ-092 (colours part)". The duplicates left were found on 2026-12-25 by going through every Settings card and every other form that edits the same values, and the owner confirmed removing both on a decision card the same day ("Both"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-25 (pending merge of both pull requests).
- **Found and kept:** the language picker in the footer (it also works signed out, next to Profile's language); creating a wedding from Settings > Your weddings and from the planner page or welcome page (couples have only the Settings one); the background choice on the colours page (part of the per-person app colours already decided under the colours part).
- **(a) One Emails card** (PR #234, merged 2026-12-25, no migration): "Reminder emails" and "Email notifications" are one Settings card titled Emails, under the `reminders` card id; the `notifications` card id is retired and dropped from stored arrangements. Tests: `tests/integration/settings-layout.test.js`.
- **(b) Wedding date** (this pull request, branch `claude/req-092-wedding-date`, no migration): the dashboard asks the owner for the date only while none is set; once set, it shows a "Change date" link to Settings > Wedding details instead of a second form. `POST /wedding/date` stays for setting it the first time. Tests: `tests/integration/planning.test.js`.
- **Verification evidence:** `npm run check` on each branch (results in each pull request).
- **Not verified:** a manual look in a browser at phone width and in other themes; both changes reuse existing styles.

#### CLD-099 and CLD-104: Drop the retired brand palette and music section columns

- **Source:** follow-ups of REQ-092 (CLD-099, numbered CLD-083 before it was found taken) and REQ-086 (CLD-104), each waiting for its copy migration (054, 066) to run in production; the owner confirmed both had run on a decision card on 2026-12-25 ("Yes, production is migrated"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-25 (pending merge).
- **Implementation:** migration `076_drop_retired_columns.sql` drops `users.brand_palette`, `music_tracks.section` and its constraint `uq_music_wedding_section_track` (its old index goes with the column), then makes `music_tracks.section_id` NOT NULL. If a song still has no section (one saved with a blank name before 066, which nothing shows), it says so with a notice and leaves the column nullable instead of deleting anything; running it again once that is fixed finishes the job. The README schema and the frontend doc are updated.
- **Verification evidence:** `tests/integration/dj.test.js` (066 then 076 on an old-shaped table; 076 drops the column, sets NOT NULL, leaves a song without a section alone and finishes when run again); `tests/integration/themes.test.js` (049 and 054 run on a table with the old column re-added, then 076 drops it). `npm run check` results are in the pull request.
- **Owner action:** `npm run migrate` in production applies 076.

#### CLD-011: Activity log follow-ups

- **Source:** activity log review follow-ups (Owner: Claude | Status: In Progress | Priority: Unprioritized | Refs: PR #41, REQ-059 (archived), `src/middleware/activity.js`). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge of the Spanish wording pull request).
- **French wording (closed without change, 2026-12-26):** French success messages, which the log reuses, say "enregistré" for saves (42 of 48) and "mis à jour", "changé" or "modifié" only where French would (a role, an RSVP or a status updated, an email changed, a plan element modified). That is idiomatic, not a mix of regional words like Spanish's añadir and agregar, so nothing changes.
- **Work done:** Activity log follow-ups. Done 2026-12-26 in the CLD-011 Spanish wording pull request (owner chose "Agregar (Latin America)", confirmed in the thread 2026-12-25): every Spanish "añadir" form is now "agregar", matching the buttons, so the activity log no longer mixes the two (`src/i18n/es.js`). Done 2026-12-24 in the CLD-011 raw values pull request: default budget categories, rooms and music sections named by the app are stored with their translation key (`withRawVars`, `_raw`) and shown in each reader's language (`readerVars`); typed names stay as typed; the log's room wording no longer doubles "Room" for an unnamed room (`tests/integration/activity-raw-values.test.js`). Done 2026-12-24 in the CLD-011 ticks and moves pull request: ticked and unticked tasks, whole-wedding templates applied and pieces dragged on a plan are logged (`noteActivity`; a run of drags of one piece by one person within `DRAG_LOG_MINUTES` is one entry; `tests/integration/activity-notes.test.js`). Done 2026-12-24 in the CLD-011 trial names pull request: when a trial becomes a real account, its entries in the log take the person's name instead of "Guest" (`convertTrial`, `tests/integration/trial.test.js`). Done 2026-12-24 in the CLD-011 wedding settings log pull request: the owner's changes to the wedding's details, invites, colleagues, roles and members, and joins and hand-overs (in the wedding joined), are logged under Settings with no stored values, so never an email (`ACTIVITY_SETTINGS_KEYS`, `logWeddingSettings`, `tests/integration/activity-settings.test.js`). Done 2026-12-24 in the CLD-011 coverage-test pull request: `tests/unit/activity-coverage.test.js` fails when a success message's section is neither logged (`ACTIVITY_SECTIONS`) nor listed as left out on purpose (personal, public, or wedding settings, members and invites not logged yet). Done 2026-12-23 in the CLD-011 photo and invoice names pull request: removed inspiration photos (by their description, when they have one) and deleted invoices (by number) are named in the log. Done 2026-12-22 in the CLD-011 more-names pull request: removed payments (the vendor), proposals, colours, custom fields, seating tables and labelled layout pieces are named in the log too. Done 2026-12-21 in the CLD-011 log wording pull request: log-only wording (`ACTIVITY_WORDING`, `activity.log.*`) for second-person and bare messages, and removals of guests, vendors, tasks, expenses, decisions, appointments, gifts, room blocks, files and songs name what was removed; older entries keep their message (`tests/integration/activity.test.js`, `tests/unit/activity-wording.test.js`). Done 2026-12-20 in the CLD-011 pull request: pages on (time, id) so equal timestamps never drop a row; "0 songs removed" and other zero counts are not logged; `user_id` is indexed (migration 059). Already done before: the day and time are worked out in JavaScript (`models/activity.js`, CLD-082).
- **Verification evidence:** the tests named above; `npm run check` results are in each pull request.

#### CLD-037: Side header review leftovers

- **Source:** PR #52 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20.
- **Objective:** five leftovers from the side header review, each checked against the current code first.
- **Implementation:** fixed: `.page-banners` (trial and plan notices) is hidden when printing (`@media print` in `public/css/main.css`); after a failed POST, `res.locals.currentUrl` (`src/app.js`) is the `return_to` that POST carried, when it is a local path, so the page's menu, language and return-to forms no longer send people to a POST-only address (for example `/settings/password`); the current-wedding menu shows the full wedding name as a tooltip (`title`) where the ellipsis cuts it. No longer applicable: "render groups open from the server" and "reopen them on resize": since the minimized-menu work (PRs #56, #57, REQ-081) nav groups start closed on every page and nothing in `app.js` opens them, so there is no flash or resize case; "the chevron transition ignores reduced motion": the global `prefers-reduced-motion: reduce` rule in `main.css` turns every transition off.
- **Verification:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,220 of 1,220 passed. New: `tests/integration/return-after-error.test.js` (return-to fields after a failed password change point to the posted page, never the POST-only address or an outside address); `tests/unit/print-banners.test.js` (the print rule hides `.page-banners`).
- **Not verified:** a printed page and the wedding-name tooltip in a real browser.
- **Outcome:** closed. The "hide button" item had already moved to CLD-037a.

#### CLD-040: Search engine minors

- **Source:** PRs #54 and #55 reviews (REQ-070). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** four small follow-ups from the search engine work.
- **Implementation:** Spanish `meta.try` no longer says "registrarte" twice ("sin crear una cuenta"); Spanish `meta.registerCouple` uses "tú" like the rest of the Spanish text. The invitation page (`src/controllers/invites.js`) and unsubscribe page (`src/controllers/reminders.js`) send `Cache-Control: private, no-store` like RSVP and inquiry, also to people who are signed out. [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md) now says an audit lists seven intended noindex pages while the legal pages are drafts, five once they are final (the earlier audit record says five).
- **Verification evidence:** `tests/integration/seo.test.js` checks both headers on both pages for a signed-out visitor. `npm run check` results are in the pull request.
- **Not verified:** the Spanish wording by a native speaker; no new search audit was run.

#### CLD-063: The home link keeps its name when only the logo shows

- **Source:** QA-009 (UX audit, 2026-12-08); fixed in the design review the owner asked for on 2026-12-09. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** screen readers announce the home link as "Forever Planner" on phones and in the minimized side header, where the name is hidden and only the logo shows.
- **Implementation:** `aria-label="Forever Planner"` on `.brand` in `src/views/partials/header.ejs` (the same words as the visible name, so voice control still matches it). No style change.
- **Verification evidence:** `tests/integration/side-header.test.js` (the label on four signed-in pages); Chromium at 390 px (iPhone 13 emulation) and 1280 px: the accessibility tree has one link named "Forever Planner", none before.
- **Not verified:** a real screen reader (ENG-006).

#### CLD-064: The wedding switcher shows keyboard focus

- **Source:** QA-010 (UX audit, 2026-12-08); fixed in the design review the owner asked for on 2026-12-09. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** a keyboard user can see which wedding in the switcher has focus.
- **Implementation:** `.wedding-menu__option:focus-visible` in `public/css/main.css` keeps the shared `3px solid var(--focus)` ring (inset by 3 px so the menu's edge does not clip it) instead of `outline: none`; hover keeps its background only. Mouse and touch users see no change.
- **Verification evidence:** `tests/unit/wedding-menu-focus.test.js` (fails on the old rule); Chromium at 390 px, a planner with two weddings, Tab into the open switcher: computed outline `3px solid` in the focus colour, none before.
- **Not verified:** Safari, Firefox, custom colour palettes on screen (the focus token is shared).

#### CLD-065: Days outside the month are readable in the dark calendar

- **Source:** QA-011 (UX audit, 2026-12-08); fixed in the design review the owner asked for on 2026-12-09. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** the day numbers of the previous and next month on `/calendar` meet AA text contrast (4.5:1) in light and dark mode.
- **Implementation:** `.month-grid__day--outside` in `public/css/main.css` drops `opacity: 0.6`; those days are still told apart by having no card and the muted colour (`--text-muted` on `--bg` is AA in every theme, `tests/unit/themes.test.js`).
- **Verification evidence:** `tests/unit/calendar-contrast.test.js` (no opacity or filter on the rule); axe-core `color-contrast` on `/calendar` at 1280 px in dark mode, Chromium: one violation at 4.01:1 before, none after.
- **Not verified:** custom colour palettes on screen (their tokens are AA-checked by `customTokens()`).

#### CLD-066: The task progress ring no longer covers page titles on phones

- **Source:** QA-012 (UX audit, 2026-12-08); fixed in the design review the owner asked for on 2026-12-09. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** on narrow screens a page title never runs under the task progress badge at the top right.
- **Implementation:** under 52rem, when the badge is on the page (`.page-top:has(.task-badge-dock)`), the page title (`.page-header h1`) gets 3rem of padding on both sides in `public/css/main.css`, so a centred title stays centred and a long one wraps instead. The badge, its position and the subtitle are unchanged.
- **Verification evidence:** `tests/unit/task-badge-space.test.js`; Chromium at 390 px (iPhone 13 emulation), 14 signed-in pages: the dashboard title overlapped the badge before ("Our wedding dashboard" ran to 344 px under the badge at 330 px), none overlap after; "Our wedding dashboard" now takes two lines on a phone.
- **Not verified:** Safari (`:has()` needs Safari 15.4 or later; older browsers keep the previous look).

#### CLD-096: The calendar's month bar fits a phone screen

- **Source:** QA-022 (found by Claude, 2026-12-09); fixed in the design review the owner asked for on 2026-12-09. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** `/calendar` never scrolls sideways on a phone, in any language.
- **Found while fixing:** besides Spanish and French at 390 px, every language overflowed at 360 and 320 px (English by 3 px, Portuguese by 23 px, Spanish by 31 px, French by 34 px).
- **Implementation:** under 30rem `.calendar-nav` wraps in `public/css/main.css`: the month takes its own line (`order: -1`, visual only; reading order is unchanged) and Previous and Next sit under it at either side. Wider screens are unchanged.
- **Verification evidence:** `tests/unit/calendar-nav-phone.test.js`; Chromium with touch at 390, 360 and 320 px in all four languages: 9 of 12 combinations scrolled sideways before, none after.

#### CLD-100: Delete is red and asks once more, even without JavaScript

- **Source:** QA-013 (UX audit, 2026-12-08); the owner chose "Build all three" on 2026-12-09 for the remaining design-review suggestions. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** on a phone, Delete under a row does not look like Edit, and a single tap never deletes, with or without JavaScript (deletes cannot be undone).
- **Implementation:** `partials/row-actions.ejs`, used by 14 list pages: with a `confirm` message, Delete is now the `<summary>` of a `<details class="row-actions__delete">`, and opening it shows the message and the real Delete button (`btn-danger`) in a small panel; the browser dialog (`data-confirm`) is no longer added there, so there is one confirmation, not two. Rows without a message (time entries) keep a direct Delete button. `.link-action--danger` is red at all times and the gap between Edit and Delete is wider (`public/css/main.css`). Delete routes and forms are unchanged.
- **Verification evidence:** `tests/integration/dashboard-tasks.test.js` (Delete only opens the confirmation; no `data-confirm`), `tests/integration/payments.test.js` (the vendor message still names the payments); Chromium with iPhone 13 emulation on `/budget`, JavaScript on and off: the first tap opens the panel and deletes nothing, the second deletes, and no browser dialog appears.
- **Not verified:** Safari; the 42 other forms that use `data-confirm` (for example removing a member, clearing a rating) still confirm only with JavaScript.

#### CLD-103: Guest and budget lists start sooner on phones

- **Source:** QA-015 (UX audit, 2026-12-08); the owner chose "Build all three" on 2026-12-09 for the remaining design-review suggestions. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** on a phone, less scrolling before the guest list and the expenses, without hiding anything.
- **Implementation:** under 40rem the compact summary tiles (`.stats-grid--compact`: guests, planner, business) and the budget summary (`.budget-summary`) sit two to a row, an odd last tile spanning the row, with smaller figures (`public/css/main.css`). The "Guest RSVP links" panel on `/guests` no longer opens by itself when some guests have no link: it starts folded (still opened by an error) and its heading says how many guests have no link yet (`rsvpLinks.missing`/`missingOne`, four languages). Import stays folded, as before.
- **Verification evidence:** `tests/unit/phone-summary-grid.test.js`; `tests/integration/rsvp.test.js` (folded, with "3 guests have no link yet", and no note once every guest has one). Chromium with iPhone 13 emulation on the trial wedding, English and French: the guest list heading moved from 1,180 px to 887 px down, and the budget summary from 651 px to 372 px tall (expenses from 2,148 px to 1,737 px); no sideways scroll.
- **Not verified:** Safari; very long amounts in two columns were not tried beyond the trial wedding.

#### REQ-098: A message that names a page links to it

- **Source:** the owner in the project chat, 2026-12-09, during the design review ("turn the page name into a link to that area"); proposal `notes/future/2026-12-09-place-links.md`; the owner chose "Build all three" on 2026-12-09. **Owner:** Claude. **Final status:** Completed (first round). **Completed:** 2026-12-09.
- **Objective:** when a message tells someone to go to a page, the page's name is a link there, for people who can open it, in all four languages and without JavaScript.
- **Decisions made by Claude, open to the owner:** P2, links use the standard page name, not a name the person gave the page in Settings > Menu; P3, app pages first, emails (billing, reminders, notification footers) stay plain words for now.
- **Implementation:** translations mark the words, `[Templates page](place:templates)`; `translateParts()` in `src/i18n/index.js` reads the marks before filling `{placeholders}` (a value can never make a link) and `translate()` returns the plain words, so emails, the activity log and JSON are unchanged. `PLACES` in `src/utils/places.js` maps 5 ids to paths and who gets a link (signed in, or planner); `placeText()` in `src/utils/view-helpers.js` builds the escaped HTML and is on every page as `res.locals.placeText`. The flash notice uses it, and five messages are marked: `templates.limit`, `invoices.noClients` (notices), `unsubscribe.later`, `agency.joinWeddingsHint`, `business.drill.inputHoursDefault`. Links to a Settings card open its folded section (`app.js`, as for CLD-095).
- **Verification evidence:** `tests/unit/places.test.js` (links for who can open the page, plain words for others and signed out, escaping, a value cannot make a link); `tests/unit/i18n.test.js` (place ids exist, all languages mark the same places, and an unmarked "in Settings" or "the … page" fails the build except 4 email and legal strings); `tests/integration/templates.test.js` (the template-limit notice links to the Templates page).
- **Not verified:** Safari. Without JavaScript a link to a Settings card lands on the page with its section folded.

#### CLD-097: The footer's legal links are big enough to tap

- **Source:** QA-018 (UX audit, 2026-12-08); fixed in the design review the owner asked for on 2026-12-09. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** every link and control on a phone is at least the 44 px `--target` tall, or sits inside a label that is.
- **Found while fixing:** the checkboxes QA-018 listed (Settings notifications and reminders, Website) are drawn 13 to 18 px but sit in `.choice` labels 44 px tall, and tapping the label ticks them, so they already meet the target. Only the footer's "Terms of service" and "Privacy policy" links (22 px) did not.
- **Implementation:** `.footer-links a` joins the touch-target list (`min-height: var(--target)`, centred with `inline-flex`) under `(pointer: coarse), (max-width: 52rem)` in `public/css/main.css`. Desktop with a mouse is unchanged.
- **Verification evidence:** `tests/unit/touch-targets.test.js`; Chromium with iPhone 13 emulation on six signed-in pages with every folding section open: no checkbox, radio or footer link with a target under 44 px after (two footer links at 22 px before).
- **Not verified:** Safari.

#### REQ-007: Grouped navigation, styled wedding menu, task badge, question pill

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed (later reshaped by REQ-068, REQ-069, REQ-071, REQ-073). **Completed:** 2026-11-27 (PR #17; pill and one-line header PR #19).
- **Objective:** Dropdown groups (Planning, Money, Guests & venue, Event day, Planner), a styled wedding menu, the task badge just under the header, a −/+ pill on each questionnaire question, a one-line header on wide screens, and stylesheets that always match the page.
- **Evidence:** `NAV_GROUPS` in `src/constants.js`; `tests/unit/nav.test.js`; `tests/unit/assets.test.js` (hashed asset URLs).
- **Outcome:** Navigation is now the side header with customizable groups (see the records above).

#### REQ-015: Flash notifications disappear after a few seconds

- **Source:** `notes.txt` Done (PR #9). **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** `FLASH_VISIBLE_MS = 4000` in `public/js/app.js`.
- **Note (2026-12-08):** notices now float over the page instead of taking room in it: REQ-082.

#### REQ-016: Wedding colour palette page

- **Source:** `notes.txt` Done (PR #9). **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Objective:** Take a picture, upload an image or pick a hex colour, and optionally make the app match.
- **Evidence:** routes `/colors`, `/colors/app`, `/colors/app/off`; `src/controllers/colors.js`; `tests/integration/colors.test.js`; `tests/unit/palette.test.js`.

#### REQ-018: Redo the logo

- **Source:** `notes.txt` Done (PR #9). **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** `public/images/logo.svg` exists. How it looks cannot be judged from code.

#### REQ-019: Settings > Appearance changes colours live, with a configurable background

- **Source:** `notes.txt` Done (PR #9). **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** route `/settings/appearance`; `tests/integration/appearance.test.js`; `tests/integration/themes.test.js`.

#### REQ-020: Better wedding selector dropdown in the header

- **Source:** `notes.txt` Done (PR #9). **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** route `/wedding/switch`. The visual improvement itself is not assessable from code.

#### REQ-025: Colour theme for the app, and a planner brand palette clients see

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR not stated).
- **Evidence:** `PALETTES` and `THEME_MODES` in `src/constants.js`; `users.theme_palette` and `users.brand_palette`; `tests/integration/themes.test.js`; `tests/unit/custom-theme.test.js`; route `/css/custom/:key.css`.

#### REQ-027: French and Brazilian Portuguese alongside English and Spanish

- **Source:** `notes.txt` Done (PR #23, "checked by native speakers"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29.
- **Evidence:** `src/i18n/{en,es,fr,pt}.js`; `tests/unit/i18n.test.js` (missing, unused and mismatched keys).
- **Limitation:** the native-speaker review cannot be confirmed from the repository. Wording leftovers are tracked under CLD-031, CLD-038, CLD-040, CLD-043, CLD-044 and CLD-045.

#### REQ-082: Notices float over the page; saving keeps the scroll position

- **Source:** the owner's feedback in the project chat (2026-12-08), the first two items of a longer list. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-3i3ygf`, pending merge).
- **Objective:** Success, info and error notices (flash) hover over the page instead of pushing it down, so nothing moves when one appears or fades; saving a form or ticking a task off brings the page back where it was instead of at the top.
- **Implementation:** `public/css/main.css`: inside `@media (scripting: enabled)` the `.flash` is fixed at the bottom centre of the screen (above the confetti and the side menu, clear of the phone's safe area, with a shadow); without scripts it stays in the page, because it cannot be closed there. A media query, not the `.js` class, so it never jumps at first paint. `public/js/scroll-keep.js` (pure helpers `noteFor`, `restoreTo`) and "Keep the scroll position" in `public/js/app.js`: a posting form notes the path and scroll position in `sessionStorage`; when the same path loads within 30 seconds the page scrolls back (once more on `load` unless the person has moved). Not restored on another page, with form errors (the summary is at the top), with a `#anchor`, or for forms whose submit was cancelled or handled with `fetch`. Loaded from `partials/head.ejs`; not precached by the service worker (`app.js` works without it), so `sw.js` `VERSION` is unchanged.
- **Verification:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL 16 : 867 of 867 passed. New: `tests/unit/scroll-keep.test.js` (same page restored, other page, form errors, anchor, expiry, tampered notes; notice fixed only with scripts; script order). In Chromium on the checklist, at 1280 px and as an iPhone 13: ticking a task 1,176 px (desktop) and 1,791 px (phone) down came back at exactly that position; the notice was fixed 16 px above the bottom edge, inside the screen; the page did not move when it faded; no console errors. With JavaScript off at 390 px the notice stays in the page and the page opens at the top, as before.
- **Not verified:** Safari and Firefox on real devices; browsers older than the `scripting` media feature (Chrome 120, Firefox 113, Safari 17) keep the notice in the page.
- **Outcome:** The rest of the owner's list (confetti, music, settings, automations and more) is handled in other threads.

#### REQ-092 (colours part): One colour choice per person; company colours and wedding colours never recolour anyone else's app

- **Source:** the owner in the project chat, 2026-12-09, then two decision cards the same day ("Yes, as read"; "Website only"). **Owner:** Claude. **Final status:** Completed for colours; the rest of REQ-092 (other duplicate settings) stays open in actions.md. **Completed:** 2026-12-09 (PR #107, pending merge).
- **Objective:** remove the duplicate colour palette choice in Settings, keeping light and dark mode and company colours; company colours set a planner's own palette and do not change the whole wedding; a wedding's own colours style only its public website.
- **Before:** planners had two colour choices on Settings: their own palette (Appearance) and a brand palette (Your business) that recoloured their clients' pages inside the planner's weddings and the wedding website. The Wedding colours page could also switch a wedding's colours on for everyone in the app.
- **Implementation:** the brand palette field leaves `src/views/settings/business.ejs` (`validateBusiness` and `updateBusiness` save the business name only); `src/views/settings/appearance.ejs` labels a planner's palette "Company colours" with a hint that clients keep their own (couples see the same choice as before) and loses the "this wedding uses its own colours" note. `resolveTheme({ user })` in `src/themes.js` uses only the person's own choice; new `siteTheme(wedding)` gives the public website the wedding's colours or the default (`controllers/websites.js`). The Wedding colours card now reads "Use these colours on the wedding website" (same routes and column) in all four languages. `owner_brand_palette` is no longer selected in `models/weddings.js` or `models/websites.js`; `brandPalette` leaves the session user; the Appearance JSON reply drops `applied`; `public/js/app.js` always previews live. Migration 054 copies a planner's brand palette into their own palette so what they saw in their weddings does not change (custom colours stay saved). `users.brand_palette` is left unread for one release (CLD-099 drops it). Two landing-page lines promising clients the planner's brand colours were reworded in all four languages.
- **Verification evidence:** `tests/integration/themes.test.js` (company colours apply to the planner only, clients keep their own, a posted `brand_palette` is ignored, couples see no "Company colours", wedding colours leave the app alone, migration 054 copies and is idempotent), `tests/integration/colors.test.js` (the switch saves the website colours and leaves every member's app unchanged), `tests/integration/website.test.js` (the site wears the wedding's colours), `tests/unit/custom-theme.test.js` and `tests/unit/themes.test.js` (`resolveTheme`, `siteTheme`). `npm run check` and the browser checks: see the pull request.
- **Not verified:** Safari and Firefox, native-speaker review of the new es, fr and pt text.

#### CLD-106: Small layout defects on planner and checklist pages

- **Source:** QA-025 (found by Claude while testing setup as a new planner, 2026-12-26). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** on touch screens `.disclosure summary` and `.playlist__export summary` reach 44 px with padding instead of `inline-flex`, so their triangle shows again; `.hint + .form-grid` and `.inline-form + .form-stack` keep a space above the form (`public/css/main.css`); the inquiry form's buttons on Leads are left-aligned (`src/views/leads.ejs`).
- **Verification evidence:** `tests/unit/form-spacing.test.js`; checked in Chromium at 1280 px and at 390 px with touch (summaries 44 px high, no sideways scrolling). `npm run check` results are in the pull request.
- **Not verified:** a real phone, Safari and Firefox.

#### REQ-099: A calmer first screen for a new planner

- **Source:** idea 3 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md), approved by the owner on a decision card, 2026-12-26. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** until a planner has a wedding (past and archived ones count, vendor seats do not), `/planner` leaves out the search box, the counts, Payments due and the wedding list, so the form to add a wedding is what is left. The counts still show when a lead is due for follow-up. `hasWeddings` in `findPlannerWorkload` (`src/models/planner.js`), `src/views/planner.ejs`.
- **Verification evidence:** `tests/integration/planner-first-day.test.js` (no wedding, a refused form, a lead to follow up, a past wedding). `npm run check` results are in the pull request.

#### REQ-100: Dated example tasks

- **Source:** idea 4 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md), approved by the owner on a decision card, 2026-12-26. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** "Start with example tasks" gives each task a due date counted back from the wedding day, the same dates as the trial (`exampleTasks` in `src/utils/example-tasks.js`, used by both). A wedding closer than 160 days gets the same order squeezed into the days left, so nothing starts overdue; a wedding without a date, or one that is over, gets undated tasks as before. Tasks already added are not changed.
- **Verification evidence:** `tests/unit/example-tasks.test.js`, `tests/integration/planning.test.js`. `npm run check` results are in the pull request.

#### REQ-101: Setup list on the planner's home

- **Source:** idea 2 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md), approved by the owner on a decision card, 2026-12-26. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** `/planner` lists four steps with links: business name, first client wedding, first automation, inquiry form. Steps outside the person's plan are left out, a done step is ticked from the data itself, and the list goes away when all are done or the person hides it (`POST /planner/setup/hide`, `users.setup_hidden_at`, migration `077_planner_setup.sql`; the owner runs `npm run migrate`). It is not shown on a read-only account. The couple's "Getting started" list uses the same partial (`src/views/partials/setup-steps.ejs`). The emails step from the idea is left out: emails are on by default, so there is nothing that would tick it.
- **Verification evidence:** `tests/integration/planner-first-day.test.js`. `npm run check` results are in the pull request.

#### REQ-102: Ready-made automations

- **Source:** idea 1 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md), approved by the owner on a decision card, 2026-12-26: off until turned on, wording checked by the owner before the merge. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** `/automations` offers five ready-made rules (venue, caterer, photographer, florist, DJ or band booked), each with four dated tasks to look at first, and a button for one or for all. Turning one on makes an ordinary rule and checklist template of the planner's, in their language (`AUTOMATION_STARTERS`, `src/utils/automation-starters.js`, `addStarterAutomations` in `src/models/automations.js`, `POST /automations/ready-made`). One is no longer offered once the planner has a rule for that vendor category; a template that already has the name is used as it is. Professional and Agency only, like the other rules. No migration.
- **Left out:** a rule for an approved menu, because decision rules match words in the title and that word differs per language. Changing the tasks inside a template needs idea 5, still proposed.
- **Verification evidence:** `tests/integration/automation-starters.test.js`, `tests/unit/i18n.test.js`. `npm run check` results are in the pull request.

#### REQ-103: Write and edit checklist templates

- **Source:** idea 5 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md), approved by the owner in the project thread ("Build it"), 2026-12-26. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** `/templates/new` writes a checklist template without a wedding; `/templates/:id/edit` changes a template's name, tasks, categories and days before the wedding (`src/views/edit-template.ejs`, `validateChecklistTemplate`, `createChecklistTemplate` and `updateChecklistTemplate` in `src/models/templates.js`). It reuses the questionnaire builder's −/+ rows, with and without JavaScript. Links between tasks are kept and follow a reworded task. Each automation links to its tasks. The separate Rename control is gone for checklist templates, because Edit holds the name. Tasks already added to weddings do not change. No migration.
- **Not included:** the tasks inside a whole-wedding template, and changing what a task waits for.
- **Verification evidence:** `tests/integration/template-editor.test.js`, `tests/unit/templates.test.js`. `npm run check` results are in the pull request.

#### REQ-104: One Automations page

- **Source:** idea 6 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to continue with as many tasks as possible. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** `/automations` has a card "What already runs by itself": tasks for booked vendors, the template for new client weddings, reminder emails and email notifications, each marked On or Off, with what it does now and a link to where it is changed (`src/utils/built-in-automations.js`). A line says so when the site has no email set up. The planner's own rules are now marked On as well as Off. The settings stay where they are. No new route, no migration.
- **Not included:** the page stays Professional and Agency only, so Solo planners do not see the list; showing it to them would change what a plan includes. A decision's own checklist template is chosen per decision and is not listed.
- **Verification evidence:** `tests/unit/built-in-automations.test.js`, `tests/integration/built-in-automations.test.js`. `npm run check` results are in the pull request.

#### REQ-105: Simpler automation form

- **Source:** idea 7 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to keep the ideas moving. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** the add and edit forms show only the filter that fits the chosen trigger. The name moved to the end and is optional: the empty field shows the name the rule will get ("Photographer: Photography tasks"), and the server gives that name when it is left empty (`src/utils/automation-name.js`, `src/views/partials/automation-fields.ejs`, `public/js/app.js`). Without JavaScript both filters show as before and an empty name works too. Existing rules keep their names. No new route, no migration.
- **Verification evidence:** `tests/integration/automations.test.js`; the form's script was checked by hand in Chromium. `npm run check` results are in the pull request.

#### REQ-106: Do this every time

- **Source:** idea 8 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to continue with as many tasks as possible. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** once a decision's own checklist template was added on approval, the planner whose template it is sees "Do this every time" on Decisions. It opens the automation form filled in: name and title text from the decision, trigger "A decision is approved", the same template. Nothing is saved until the planner sends the form. The link goes away once a rule of theirs covers that title and template, also a rule they turned off, and at the limit of 20 (`findRepeatableDecisions` in `src/models/automations.js`, `showAutomations`). Professional and Agency only, like the rules themselves. No new route, no migration.
- **Verification evidence:** `tests/integration/repeat-decision.test.js`. `npm run check` results are in the pull request.

#### REQ-107: Planner wording in client weddings

- **Source:** idea 9 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to keep building the ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** on a client wedding's dashboard a planner reads "Client wedding dashboard", "Set the wedding date", "Add the first guests", "Start the checklist", "Invite the couple" and, afterwards, "The wedding was on …" (`speaksToPlanner` in `src/controllers/dashboard.js`). The couple in that wedding, and anyone in a wedding without a planner, keep the couple's wording. Wording only: steps, links and permissions are unchanged. No migration.
- **Not included:** other pages that say "your wedding", such as the public website's heading.
- **Verification evidence:** `tests/integration/planner-wording.test.js`. `npm run check` results are in the pull request.

#### REQ-108: Tighter task rows on desktop

- **Source:** idea 10 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to keep building the ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** above 52rem a checklist task's category, date, Edit and Delete sit on the task's own line, so a one-line task takes about 46 px instead of 104 px (`.item-card--task` in `public/css/main.css`). A long task, what it waits for, custom values and an open delete question still use more lines. Phones and narrow windows are unchanged. Styles only.
- **Verification evidence:** `tests/unit/task-row.test.js`; row heights measured in Chromium at 1280, 1024, 840 and 390 px. `npm run check` results are in the pull request.

#### REQ-109: Calmer Settings

- **Source:** idea 11 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md) and part of QA-017; the owner asked in the project chat on 2026-12-26 to keep building the ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** the explanation of dragging and resizing moved from the top of Settings into "Arrange this page"; the handles still point to it for screen readers. Without an open wedding the page is headed "Your settings" instead of "Wedding settings". The handles, the arrange form and what is saved are unchanged. No migration.
- **Verification evidence:** `tests/integration/settings-calm.test.js`. `npm run check` results are in the pull request.

#### REQ-110: Shorter Business page

- **Source:** idea 12 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to keep building the ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** on `/business`, two or more months with nothing invoiced, collected or logged share one folded line at the end of the money list; so do months without a wedding in the weddings-ahead list. This month and a month opened with `?month=` are never folded, and each folded month still opens in place. Figures and totals are unchanged. No migration.
- **Verification evidence:** a new test in `tests/integration/business-month.test.js`. `npm run check` results are in the pull request.

#### REQ-111: One style for buttons and folding sections

- **Source:** idea 13 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md) and QA-016; the owner asked in the project chat on 2026-12-26 to keep building the ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** the button that saves what a person filled in is `btn-primary` on every form, small ones in cards included; second choices, one-tap actions and the small buttons repeated in rows stay secondary or ghost. Everything that folds shows the same chevron, from one rule in `main.css`; the round plus and the browser's triangle are gone. The rule is in [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md). What the forms do is unchanged. No migration.
- **Verification evidence:** `tests/unit/consistent-controls.test.js`. `npm run check` results are in the pull request.
- **Outcome:** the type-scale and breakpoint tokens QA-016 mentions for later are not part of this.

#### REQ-112: Line icons instead of emoji

- **Source:** idea 14 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner asked in the project chat on 2026-12-26 to keep building the ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-26 (pending merge).
- **Implementation:** the dashboard's counts and the messages on empty lists use the menu's line icons (`partials/nav-icon.ejs` with `navIcon(name)`), which follow the chosen colours and look the same on every device. Emoji stay on the wedding-day countdown, invitations and the emergency card. No migration.
- **Verification evidence:** `tests/unit/line-icons.test.js`. `npm run check` results are in the pull request.

#### REQ-113: Solo planners see what already runs by itself

- **Source:** the open question of REQ-104; the owner chose "Yes, include Solo" on a decision card. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-27 (pending merge).
- **Implementation:** a planner on Solo can open `/automations` and sees the card "What already runs by itself" and a line that their own automations are part of Professional and Agency, with a link to Billing (`showAutomations` in `src/controllers/automations.js`, `src/views/automations.ejs`). Rules, ready-made automations and the run history are not shown, and every route that opens or changes a rule still sends Solo to Billing. Rules kept from an earlier plan still do not run. Prices, plan features and other roles are unchanged. No migration.
- **Verification evidence:** `tests/integration/built-in-automations.test.js`, `tests/integration/automations.test.js`. `npm run check` results are in the pull request.

#### REQ-114: Try it as a planner

- **Source:** idea 15 of [planner setup and look](future/2026-12-26-planner-setup-and-look.md); the owner chose "Professional features" on a decision card on 2026-12-29. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-29 (pending merge).
- **Implementation:** `/try` offers a planner's trial beside the couple's: a planner account with two example client weddings, two leads, an invoice and the ready-made "Photographer booked" automation, in the visitor's language (`src/utils/trial-examples.js`, `createPlannerTrial` in `src/models/trials.js`). It has Professional features and takes no founding number. Signing up as a planner keeps everything and starts a fresh 14-day trial; signing up as a couple keeps the weddings and deletes the planner-only records. Turning on the inquiry form, emailing an invoice and connecting Stripe now need a real account, as inviting people already did. Idle trials are deleted after a day as before. No migration.
- **Verification evidence:** `tests/integration/planner-trial.test.js`, `tests/integration/trial.test.js`. `npm run check` results are in the pull request.

#### REQ-115: Money history

- **Source:** item 8 of section 7 in the [roadmap audit](future/2026-12-08-roadmap-feature-audit.md) ("Financial change history"); the owner asked on 2026-12-31 to continue with the future list, three at a time. **Owner:** Claude. **Final status:** Completed. **Completed:** 2027-01-01 (pending merge).
- **Implementation:** each change to the budget limit, a category plan, an expense, a contract total or a vendor payment (amount, due date, paid date) is recorded with its old and new value, who and when, in the same transaction (`src/models/money-changes.js`, migration 078 `money_changes`; the owner runs `npm run migrate`). Shown on `/budget/history`, linked from the budget and the activity log, and under Payments on the vendor page; vendors never see it. Included in the owner's data download. Rows are kept as long as the wedding, like the activity log.
- **Left out:** invoice lines, which the audit also named: invoices have their own currency, readers and void rules, so they need their own view.
- **Verification evidence:** `tests/integration/money-history.test.js`. `npm run check` results are in the pull request.

#### REQ-116: Payment plan from a vendor's contract

- **Source:** item 9 of section 7 in the [roadmap audit](future/2026-12-08-roadmap-feature-audit.md) ("Payment schedules"); same owner request as REQ-115. **Owner:** Claude. **Final status:** Completed. **Completed:** 2027-01-01 (pending merge).
- **Implementation:** while a contract has something unscheduled, editors get "Plan payments from the contract" on the vendor page: an optional deposit (percentage or amount, with a due date) and a final payment a number of days before the wedding (30 unless changed, like the booked-vendor task). `splitContract` and `createPaymentPlan` in `src/models/payments.js`; no migration. The payments are ordinary ones afterwards and do not follow later changes to the contract or the wedding date.
- **Verification evidence:** `tests/unit/payment-plan.test.js`, `tests/integration/payment-plan.test.js`. `npm run check` results are in the pull request.

#### REQ-117: Budget and vendor payments as CSV

- **Source:** item 10 of section 7 in the [roadmap audit](future/2026-12-08-roadmap-feature-audit.md) ("Budget and payments CSV"); same owner request as REQ-115. **Owner:** Claude. **Final status:** Completed. **Completed:** 2027-01-01 (pending merge).
- **Implementation:** two links on the budget page download the budget by category (planned, committed, left of plan) and every vendor payment (vendor, category, status, payment, amount, due, paid, note), with headings in the reader's language. Open to everyone who sees the budget; vendors are refused. `downloadBudgetCategories` and `downloadVendorPayments` in `src/controllers/budget.js`; no migration.
- **Verification evidence:** `tests/integration/budget-csv.test.js`, `tests/unit/csv.test.js`. `npm run check` results are in the pull request.

#### REQ-118: Vendors confirm their own times

- **Source:** item 11 of section 7 in the [roadmap audit](future/2026-12-08-roadmap-feature-audit.md) ("Vendor portal additions"); the owner said "Continue" on 2027-01-01 after being told this was next. **Owner:** Claude. **Final status:** Completed. **Completed:** 2027-01-01 (pending merge).
- **Implementation:** a vendor with access sees "Your times on the day" on their home and a confirm button on their own schedule items; the team sees who confirmed and who has not. A change of time, place or vendor drops the confirmation. Migration 079 (`schedule_items.vendor_confirmed_at`; the owner runs `npm run migrate`), `setVendorConfirmed`, `requireVendorMember`.
- **Left out:** tasks assigned to a vendor, the third part of item 11: the checklist is private to the couple today, so it needs its own design. No email is sent when a vendor confirms; it is in the activity log.
- **Verification evidence:** `tests/integration/vendor-confirm.test.js`. `npm run check` results are in the pull request.

#### REQ-119: Receipts on payments, and files by vendor

- **Source:** item 12 of section 7 in the [roadmap audit](future/2026-12-08-roadmap-feature-audit.md) ("Documents linked to vendors and payments"); same owner request as REQ-118. Files were already linked to vendors. **Owner:** Claude. **Final status:** Completed. **Completed:** 2027-01-01 (pending merge).
- **Implementation:** a payment can point at one of its vendor's files, chosen when adding or editing it and linked from the payment; the files page filters by vendor as well as by kind. Migration 080 (`vendor_payments.file_id`; the owner runs `npm run migrate`).
- **Verification evidence:** `tests/integration/payment-files.test.js`. `npm run check` results are in the pull request.

### Planning tools

#### CLD-016: Schedule items after midnight come after the evening

- **Source:** PR #44 review, QA-001. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19.
- **Objective:** a 1 AM shuttle sorted before the morning; End time had no hint that an earlier time means the next day; "(next day)" could wrap in the narrow time column; copying an overnight item through a template was untested.
- **Implementation:** a fixed day start instead of a per-wedding setting (no schema change): `SCHEDULE_DAY_STARTS_AT` = 05:00 in `src/constants.js`, and `afterMidnight` in `src/models/schedule.js` sorts earlier starts after the rest of their part of the day in `findScheduleItems` (timeline, print view, day-of mode and its "next up") and `findPublicSchedule` (guest website). This replaces the clock order within a part that REQ-005's teardown test described. End time has the hint `schedule.endHint` (all four languages, linked by `aria-describedby`). On the timeline "(next day)" is wrapped in `.timeline__next-day` (`white-space: nowrap`). `docs/architecture/dates-and-time-zones.md` and `offline-and-caching.md` updated.
- **Verification evidence:** new tests in `tests/integration/schedule.test.js` (order on the timeline, print and day-of with the 04:59/05:00 edge, "next up" after the evening; the hint and the nowrap span), `website.test.js` (the guest website lists a 00:30 item after dinner) and `templates.test.js` (an overnight item copied through a schedule template keeps 22:00 to 01:30 and shows "next day"). Updated: the CLD-047 midnight test (midnight now after 23:59) and the REQ-005 teardown order in `day-of.test.js`. `npm run check` results are in the pull request.
- **Not verified:** in a browser at narrow widths.

#### CLD-012: Appointment `.ics` follow-ups

- **Source:** PR #36 review. **Owner:** Claude. **Final status:** Completed (one part declined, see Outcome). **Completed:** 2026-12-17.
- **Objective:** add an `X-WR-TIMEZONE` hint, and consider a real host in UIDs.
- **Implementation:** `buildIcs` and `buildCalendarFeed` in `src/utils/ics.js` add `X-WR-TIMEZONE` (an appointment file names its wedding's zone, the feed the app zone). Times stay in UTC. Recorded in [integrations-and-notifications.md](../docs/architecture/integrations-and-notifications.md).
- **Verification evidence:** `tests/unit/ics.test.js` checks the line in a file (UTC and Europe/Lisbon, with the UTC start unchanged) and in the feed. `npm run check` results are in the pull request.
- **Outcome:** UIDs keep `@forever-planner` (Claude's engineering call, 2026-12-17): RFC 5545 only needs a UID to be unique and stable, and a host-based UID would change when the app moves to its own domain (SHR-001), duplicating every event already imported or subscribed. Not verified on a phone or desktop calendar app in this change.

#### CLD-025: Calendar review leftovers

- **Source:** PR #48 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** four small calendar fixes: a repeated `aria-describedby`, a feed limiter key per junk token, an empty name in the delete confirmation after a title error, and missing `SEQUENCE`/`LAST-MODIFIED` in the feed.
- **Implementation:** `src/views/calendar.ejs` passes the "For" hint as `fieldState`'s fourth argument; `calendarFeedLimiter` (`src/middleware/rateLimit.js`) keys a string that fails `isCalendarToken` by address (`ipKeyGenerator`); the edit page's delete confirmation uses the stored title (`storedTitle` in `src/controllers/calendar-events.js`, `src/views/edit-calendar-event.ejs`); `findCalendarEntries` (`src/models/calendar.js`) returns `created_at`/`updated_at` for tasks, payments, decisions, appointments and personal events, and `toFeedEvent` passes them to `buildCalendarFeed` (the archived note said personal events already supplied them; in the feed they did not). Recorded in [integrations-and-notifications.md](../docs/architecture/integrations-and-notifications.md).
- **Verification evidence:** `tests/integration/calendar-events.test.js` (one `aria-describedby` naming the hint and the errors; the stored title in the confirmation) and `tests/integration/calendar-feed.test.js` (`SEQUENCE:90` and `LAST-MODIFIED` on an edited appointment, none on the wedding day; made-up tokens from one address are refused after 30 while a real feed still answers). `npm run check` results are in the pull request.
- **Not verified:** with a strict calendar client.

#### CLD-004: Weekly reminder emails no longer repeat next Monday's items

- **Source:** PR #24 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** a weekly summary looking 7 days ahead listed next Monday's items, which next Monday's summary lists again.
- **Implementation:** `windowDays` in `src/services/reminders.js`: a weekly summary looks `reminder_days - 1` days past this week's `REMINDER_WEEKLY_DAY`, so with 7 days it covers Monday to Sunday, including when a missed Monday is caught up later in the week; daily summaries are unchanged. `findReminderCandidates` now returns `reminder_frequency`. Recorded in [integrations-and-notifications.md](../docs/architecture/integrations-and-notifications.md).
- **Verification evidence:** `tests/unit/reminder-message.test.js` ("reminder window") and `tests/integration/reminder-choices.test.js` (a task on Sunday is in Monday's email, one on next Monday is not, nor in a Tuesday catch-up, and is in next Monday's). `npm run check` results are in the pull request.
- **Outcome:** a weekly summary set to 14 or 30 days still overlaps the following weeks on purpose; only the repeated first day is gone. The intro still says "the next 7 days", counting today.

#### CLD-003: Appointments leave "Coming up" when they end

- **Source:** PR #24 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** an appointment that has ended moves to past appointments straight away instead of staying under "Coming up" until midnight.
- **Implementation:** `findAppointments` and `findUpcomingAppointments` in `src/models/appointments.js` take the wedding's date and time (`weddingNow` in `src/utils/today.js`) and compare it with the appointment's end in SQL: the end time, the next day's end for one that runs past midnight (so it stays listed after midnight until it ends), an hour after a start with no end (`APPOINTMENT_DEFAULT_MINUTES` in `src/constants.js`, now also used by `src/utils/ics.js`), and the whole day for one with no time. Used by the appointments page, the dashboard and the vendor home. Recorded in [dates-and-time-zones.md](../docs/architecture/dates-and-time-zones.md).
- **Verification evidence:** `tests/integration/appointments.test.js` ("leaves Coming up when it ends") checks each kind at 00:30, 11:30, the exact end time and 23:59, and the dashboard limit; `tests/unit/utils.test.js` checks `weddingNow` in two zones. `npm run check` results are in the pull request.
- **Not verified:** in a browser.

#### CLD-053: Day-of ticks made offline keep the time they were tapped

- **Source:** `actions.md` 2.2 (follow-up of CLD-015); owner decision 2026-12-07: keep the tap time within limits and say on screen that it is the tap time. Picked up when the owner asked to work on the next items, 2026-12-16. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-16.
- **Objective:** a tick made without signal and sent hours later is stored with the time it was tapped, not sent, and the screen says so ("Tapped at 7:42 PM"), so nobody ticks again because the time looks wrong.
- **Implementation:** `public/js/app.js` sends the queue entry's tap time as `tapped_at` with every tick (queued and straight away) and shows "Tapped at …" for a tick still waiting to send; `readTapTime` (`src/validators/schedule.js`) accepts it only if no more than two days old (the queue's own limit) and cuts a time in the future back to now; `setItemDone` (`src/models/schedule.js`) keeps the first time of an item already done and never stores a time later than the database's now; `timeOfDay` (`src/utils/today.js`) and `day-of.ejs` show the time under each done item in the wedding's zone (`dayof.tappedAt`, four languages). Without JavaScript nothing changes: the tick gets the time it arrives. No schema change.
- **Verification evidence:** `tests/unit/validators.test.js` (`readTapTime`: kept, cut back, too old, malformed), `tests/unit/utils.test.js` (`timeOfDay` across zones and midnight), `tests/integration/day-of.test.js` (a late tick keeps its tap time and shows it in the wedding's New York zone; a future time is cut to now; older than two days is now; a second tick keeps the first time; undo clears it; the line in all four languages). Chromium at phone size: ticked offline with the device clock three hours back, the row read "Waiting to send · Tapped at 6:30 AM"; back online it was sent and the database held exactly the tap time.
- **Not verified:** Safari and a real phone; a device clock that is wrong by less than two days is trusted (the owner's "within limits").

#### REQ-001: A printable floor plan, and plans that work for larger venues

- **Source:** QA-004 (tester), the advisor's P2 "floor plan exports"; `actions.md` REQ-001. Picked up when the owner asked to work on the next items, 2026-12-16. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-16.
- **Objective:** a floor plan the venue team can print or receive as a file, and a check that the layout works for large venues.
- **Implementation:** `GET /layout?print=1` (`&color=1` for colour; same `team` access as `/layout`) renders `layout-print.ejs`: the wedding's name and date, then every room on a landscape A4 page of its own (`@page a4-landscape`) with its plan, scale and a key (name, size, seated/seats; tables in number order), and the tables and pieces not on any plan. Black and white by default, like the printable schedule. "Save as PDF" in the print dialog is the export (the page says so); no new dependency. The plan drawing moved into `partials/floor-plan.ejs`, shared with `/layout`, with ids unique per room. Large venues: a 200 × 120 ft hall drew labels 8 px tall on a computer and 3 px on a phone; `planMinWidthRem` (`src/utils/floor-plan.js`) now gives rooms that need it a minimum width (60 to 160 rem), and the plan scrolls sideways inside its card (a focusable region) instead of shrinking, so labels stay at least about 9 px. Ordinary rooms (up to about 110 ft wide) look as before. New keys `layout.printable`, `printHeading`, `backFromPrint`, `printHint`, `printRoomEmpty`, `keyCaption`, `keyName`, `keySize`, `keySeated`, `offPlan` in four languages.
- **Verification evidence:** `tests/unit/floor-plan.test.js`; `tests/integration/layout-print.test.js` (link, one sheet per room, unique ids, not editable, key order, off-plan list, colour, empty room, viewer access, another wedding's rooms never shown, the large-venue scroll class, four languages). Chromium: a 200 × 120 ft hall with 40 tables, labels 13 px on screen; the page itself does not scroll sideways at 390 px; printed to PDF it gave landscape A4 pages (plan on page 1, key on page 2, the second room on page 3).
- **Not verified:** Safari and a real printer; tables' own labels can still be wider than a small round table at any room size (unchanged); rooms much deeper than wide are not given a minimum width.

#### QA-004: Venue layout for larger venues, with export or print

- **Source:** tester. **Classification:** Enhancement. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-16 (REQ-001).
- **Verification evidence:** see the REQ-001 record above.

#### REQ-097: Edit a budget expense

- **Source:** the owner on a decision card in the design review thread, 2026-12-09 ("Let budget expenses be edited"), after the review found that each expense had only Delete, so a typo meant deleting and re-adding it. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** an editor can correct an expense's description, category or amount, with the same validation, permissions and activity log as adding one, without JavaScript.
- **Implementation:** `GET` and `POST /budget/expenses/:id/edit` (`editor`) in `src/routes/index.js`; `showEditExpense` and `processEditExpense` in `src/controllers/budget.js` reuse `validateExpense` with the wedding's own categories; `findExpense` and `updateExpense` in `src/models/budget.js` are scoped by `wedding_id`. The fields moved into `partials/expense-fields.ejs`, shared by the add form on `/budget` and the new `edit-expense.ejs`; each expense row gets the usual Edit link (`partials/row-actions`). The success notice `budget.expenseSaved` (all four languages) is recorded in the activity log like the other budget changes. After saving, the page returns to `/budget` (a category filter is not kept, as for hotels). No schema change; totals still come only from `models/payments.js`.
- **Verification evidence:** `tests/integration/budget-expense-edit.test.js` (Edit link for editors only; the form shows the saved values; saving changes the row, the money figures and the activity log; negative, empty and unknown-category input returns 400 with what was typed and changes nothing; viewer, another wedding, unknown and malformed ids and a missing CSRF token change nothing); `tests/integration/role-matrix.test.js` covers the new routes. Chromium with iPhone 13 emulation in English and French: Edit opens the form, saving shows the notice and the new amount.

#### CLD-095: Templates page links to "Save as template"

- **Source:** the owner's screenshot in the project chat, 2026-12-09, through the design review: the Templates page's empty messages name a "Save as template" control that is not a link (QA-024). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** from an empty checklist or timeline template list, one tap reaches "Save as template" on the active wedding, already open.
- **Implementation:** `src/views/templates.ejs` adds a link under each empty checklist or schedule list ("Open “Save as template” on Ana & Luis’s checklist", `templates.openSaveAs.*` in all four languages), shown only with an active wedding the person can edit; it points to `/checklist#checklist-save-template` or `/schedule#schedule-save-template`, the ids now on the disclosure in `partials/template-tools.ejs`. `openTargetFold` in `public/js/app.js` also opens a folded section that is itself the link's target. Without JavaScript the link scrolls to the closed section. The existing messages are unchanged.
- **Verification evidence:** `tests/integration/templates.test.js` (both links for an editor, the ids on the checklist and schedule pages, no link for a viewer); Chromium at 390 px in English and Portuguese: the link opens the checklist with "Save as template" unfolded at the top.
- **Not verified:** Safari, native-speaker review of the new es, fr and pt text.

#### REQ-091: Delete a task from the wedding dashboard

- **Source:** the owner in the project chat, 2026-12-08, in a list of improvements: "allow deleting a task from the dashboard" ("All is for wedding"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** a task can be deleted from the wedding dashboard, with the same permission checks and confirmation as the checklist, scoped to the wedding, working without JavaScript.
- **Decision made by Claude, open to the owner:** the dashboard listed no tasks before (only the "N of M tasks done" figure), so it now has a "Next tasks" card: the five next open tasks (soonest due first, then high priority, the same order as the header badge), overdue dates in red, each with the checklist's Edit link and Delete button. Viewers see the list without the buttons; vendors keep their own home page; the card is hidden when nothing is open. Ticking a task off from the dashboard was not asked for and is not included.
- **Implementation:** `findNextTasks` in `src/models/checklist.js` (the header badge now uses it too); `showDashboard` in `src/controllers/dashboard.js`; the card in `src/views/dashboard.ejs` reuses `partials/row-actions` (plain POST form, CSRF, `return_to`, `data-confirm` "Delete the task “…”?"); `processDeleteTask` returns to `/` only when `return_to` is exactly `/`, otherwise to the checklist through `backTo`; `.due > .row-actions` in `main.css`; `dashboard.nextTasks` in all four languages. No new route or migration.
- **Verification evidence:** `tests/integration/dashboard-tasks.test.js` (order, done tasks hidden, five-task limit, empty state, form markup without script, owner and editor delete and return to the dashboard, checklist return kept, tampered `return_to`, viewer refused, vendor 404, another wedding's ids 404 both ways, malformed id, missing CSRF, signed out, double delete). `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL 16: see the pull request.
- **Not verified:** Safari, Firefox, screen readers, native-speaker review of the new es, fr and pt text.

#### REQ-008: Reusable questionnaires, proposals, email messages and follow-up templates

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-27 (PR #15).
- **Evidence:** routes `/library`, `/library/messages`, `/library/questionnaires`, `/questionnaires`; `src/models/library.js`; `tests/integration/library.test.js`; `tests/unit/library.test.js`.
- **Outcome:** Proposals in the library are text templates; vendor proposals are REQ-036.

#### REQ-009: Files per event workspace (inspiration boards, floor plans, contracts)

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR #14).
- **Evidence:** route `/files`; `src/models/files.js`; `tests/integration/files.test.js`; `tests/unit/file-types.test.js`. Stored in PostgreSQL (`wedding_files.data`).
- **Open follow-up:** manual PDF check, ENG-002.

#### REQ-010: Gamified task completion

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR #12).
- **Objective:** A progress banner in the top right with an animation on completion.
- **Evidence:** `tests/integration/celebrate.test.js`; `tests/unit/celebrate.test.js`.

#### REQ-011: Customizable checklists with due dates, priorities and owners

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR #11).
- **Evidence:** routes `/checklist`, `/checklist/:id/edit`; `src/models/checklist.js`.

#### REQ-012: Guest lists, RSVPs, meals, access needs, plus-ones and seating

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR #11).
- **Evidence:** routes `/guests`, `/seating`; `src/models/guests.js`; `tests/integration/seating.test.js`.

#### REQ-013: Several weddings with calendar, search, filters and workload summaries

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR #11).
- **Evidence:** routes `/calendar`, `/search`, `/planner`; `src/models/calendar.js`; `tests/integration/calendar.test.js`; `tests/integration/planner.test.js`.

#### REQ-014: Post-event wrap-up (final payments, rentals, feedback, archiving)

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded (PR #11).
- **Evidence:** routes `/checklist/wrap-up`, `/wedding/archive`, `/wedding/unarchive`; `tests/integration/wrapup.test.js`.

#### REQ-021: Visual seating-chart editor with table sizes and guest grouping

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** routes `/seating`, `/seating/tables`, `/layout/tables`; `tests/integration/seating.test.js`; `tests/integration/layout.test.js`.

#### REQ-017: Venue layout design page

- **Source:** `notes.txt` Done (PR #9). **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** route `/layout`; `src/validators/layout.js` (`clampToRoom`); `tests/unit/layout.test.js`; `tests/integration/layout.test.js`.

#### REQ-030: Venue layout inventory sidebar

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #22).
- **Objective:** Seating tables not on a plan appear automatically; pieces can be kept off the plan; place one or all tables at once.
- **Evidence:** routes `/layout/tables/all`, `/layout/items/:id/room`; `tests/integration/layout-rooms.test.js`.

#### REQ-031: Several rooms or floors in the venue layout

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #22).
- **Evidence:** routes `/layout/rooms`, `/layout/room`, `/layout/rooms/:id/delete`; `venue_rooms`; `tests/integration/layout-rooms.test.js`.

#### REQ-022: Budgets, quotes, contracts, deposits, payment schedules and final costs

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** routes `/budget`, `/payments/:id/*`, `/vendors/:id/contract`, `/vendors/:id/payments`; `src/models/payments.js` (status rule documented at the top of the file); `tests/integration/payments.test.js`.

#### REQ-032: Categorizable budget amounts

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-28 (PR #21).
- **Objective:** Suggested categories that can be deleted and brought back, the wedding's own categories, and a planned amount per category.
- **Evidence:** routes `/budget/categories`, `/budget/categories/suggested`, `/budget/categories/:id/plan`; `tests/integration/budget-categories.test.js`.

#### REQ-057: Budget "what if"

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #38).
- **Objective:** Try a different guest count or category plan and see the total before saving.
- **Evidence:** route `/budget/what-if`; `src/validators/what-if.js`; `src/controllers/what-if.js`; `tests/integration/budget-what-if.test.js`.
- **Open follow-up:** CLD-014.

#### CLD-014: Budget "what if" follow-ups

- **Source:** review follow-up from PR #38 (REQ-057). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19 (branch `claude/cld-014-budget-what-if`).
- **Objective:** Close the "what if" review leftovers: refuse numbers that were ignored or could lose cents, read better in every language, and add unit tests.
- **Implementation:** `validateWhatIf` (`src/validators/what-if.js`) refuses a cost per guest without a guest count (`whatIf.guestsNeeded`) and above `MAX_WHAT_IF_PER_GUEST` = 100,000 (`whatIf.perGuestMax`); new `formatNumber` (`src/utils/format.js`, exposed to views in `middleware/i18n.js`) writes the guest count for the language, always grouped ("1,200", "1.200"), and one guest is singular (`whatIf.perGuestLineOne`); the total reads "Total with these numbers"; totals rows wrap with `min(100%, 12rem)` labels (`public/css/main.css`); keeping with nothing changed says "Nothing to save" instead of "saved" (`processWhatIf`); es and pt say "lo previsto"/"o previsto" and fr "prévu" throughout instead of "planes"/"planos"/"prévisions". [financial-calculations.md](../docs/architecture/financial-calculations.md) updated.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,199 of 1,199 passed. New `tests/unit/what-if.test.js` (reading, defaults and forged categories, wrong numbers, limits and caps, cost per guest without guests, totals on top and standing in, whole cents, exact at the largest inputs, nothing to add) and new cases in `tests/integration/budget-what-if.test.js` (guests needed, huge cost refused, grouped and singular guest counts in English and Spanish, nothing to save).
- **Not verified:** the 200% zoom layout in a real browser, and native-speaker review of the es, fr and pt changes.

#### REQ-023: Editable event-day schedules

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Objective:** Vendor arrival times, contacts, setup notes and contingency plans.
- **Evidence:** routes `/schedule`, `/schedule/:id/edit`; `src/validators/schedule.js`; `tests/integration/schedule.test.js`.

#### REQ-033: Printable event-day schedule, black and white on A4 by default

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-28 (PR #21).
- **Evidence:** `/schedule?print=1`; `tests/integration/schedule.test.js` ("has a printable version without navigation", "offers the printable version in colour too").

#### REQ-024: Essential schedules and contacts on mobile, including offline

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** Not recorded.
- **Evidence:** `EVENT_PATHS` and `VERSION` in `public/sw.js`; route `/offline`; `tests/integration/offline.test.js`; `tests/unit/sw.test.js`.
- **Limitation:** not exercised on a real phone with no signal (see ENG-006).

#### REQ-056: Day-of checklist mode

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #37).
- **Objective:** A big-button, phone-first view of the schedule that ticks items off as they happen and works offline.
- **Evidence:** routes `/schedule/day`, `/schedule/:id/done`; `src/views/day-of.ejs` (progress, "next", done, undo, needs-connection state); `tests/integration/day-of.test.js`.
- **Outcome:** The list is saved offline; ticking needs a connection (CLD-015). Extra content asked for in the tester's notes is REQ-005.

#### REQ-034: Wedding-specific templates for timelines, task lists, budgets and vendor coordination

- **Source:** `notes.txt` "Partly done" (marked done). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #23).
- **Evidence:** routes `/checklist/template`, `/schedule/template`, `/templates/wedding`; `tests/integration/templates.test.js`; `tests/integration/wedding-templates.test.js`.

#### REQ-029: Custom fields and whole-wedding templates

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #23).
- **Evidence:** routes `/fields`, `/fields/:id/delete`; `src/models/custom-fields.js`; `tests/integration/custom-fields.test.js`.

#### REQ-035: Dashboard with deadlines, appointments, decisions and budget status

- **Source:** `notes.txt` "Partly done" (marked done). **Owner:** Claude. **Final status:** Completed for a single wedding's dashboard. **Completed:** 2026-11-29 (PR #25).
- **Evidence:** routes `/appointments`, `/`; `src/models/appointments.js`; `tests/integration/appointments.test.js`.
- **Outcome:** Decided on defaults because the question was not answered (see "My defaults" in [notes.md](notes.md)). The planner's all-weddings page does not show appointments yet: CLD-001.

#### REQ-036: Vendor contacts, availability, proposals, notes and key documents together

- **Source:** `notes.txt` "Partly done" (marked done). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #25).
- **Objective:** Availability on the wedding date (free, holding until a day, not free) and proposals (amount, valid until, file, accepted or declined; never counted as money spent).
- **Evidence:** routes `/vendors/:id/availability`, `/vendors/:id/proposals`, `/proposals/:id/status`; `tests/integration/vendor-proposals.test.js`.

#### REQ-053: Vendor comparison view

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #35).
- **Evidence:** route `/vendors/compare`; `tests/integration/vendor-compare.test.js`.
- **Open follow-up:** CLD-013.

#### REQ-054: Accepting a proposal can set the vendor's contract total

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #35).
- **Evidence:** `acceptProposal` in `src/models/proposals.js` (one transaction: accept, set contract total, mark Booked when `book` is set).
- **Open follow-up:** CLD-006 (decline the vendor's other proposals, ended availability hold in reminders).

#### REQ-055: Appointment invites as an `.ics` file

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #36).
- **Evidence:** route `/appointments/:id/calendar.ics`; `src/utils/ics.js`; `tests/integration/appointment-ics.test.js`; `tests/unit/ics.test.js`.
- **Open follow-up:** CLD-012, ENG-005.

#### REQ-058: Planner time tracking

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #40).
- **Evidence:** routes `/time`, `/time/rates`; `src/models/time.js`; `tests/integration/time.test.js`.

#### REQ-059: Activity log per wedding

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-02 (PR #41).
- **Objective:** Who changed what and when.
- **Evidence:** route `/activity`; `src/middleware/activity.js`; `ACTIVITY_SECTIONS` in `src/constants.js`; `tests/integration/activity.test.js`; `tests/unit/activity-middleware.test.js`.
- **Outcome:** Each entry is the success message its author saw; personal pages are never logged. Follow-ups: CLD-011.

#### REQ-060: Overnight schedule items (QA-001a)

- **Source:** `notes.txt` New ideas, from tester finding QA-001. **Owner:** Claude. **Final status:** Completed (for the overnight part; see QA-001a). **Completed:** 2026-12-04 (PR #44).
- **Evidence:** `overnightMinutes` and `MAX_OVERNIGHT_MINUTES` in `src/validators/schedule.js`; i18n key `schedule.nextDay`; `tests/integration/schedule.test.js` ("an end time earlier than the start ends the next day, on every view").
- **Outcome:** An item from 10 PM to 1 AM now ends the next day (up to 12 hours on) and every view says "(next day)". The remaining part of QA-001 stays open in [tester_findings.md](tester_findings.md).

#### REQ-061: Signing out takes effect at once

- **Source:** `notes.txt` New ideas (the owner's report: after logging out the page did not change until a refresh or another tab, which then asked to log in). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #43, "redirect at once, clear offline copies on the sign-in page").
- **Evidence:** route `/logout`; `src/middleware/auth.js` sends `Cache-Control: private, no-store` on signed-in pages; `public/sw.js` clears saved pages (`clearPages`).
- **Limitation:** the back-button behaviour in a real browser was not exercised in this audit. Open follow-ups: CLD-017.

#### CLD-017: Sign-out follow-ups

- **Source:** review follow-up from PR #43 (REQ-061). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19 (branch `claude/cld-017-sign-out-followups`).
- **Objective:** Keep a member's preview of an unpublished wedding website out of the browser cache, document what the sign-out cleanup needs, and test that the cacheable and downloadable responses still behave for signed-in people.
- **Implementation:** `showPublicSite` (`src/controllers/websites.js`) sends `private, no-store` to any signed-in viewer (so an unpublished preview cannot come back with Back after sign-out) and keeps `private, no-cache` for signed-out visitors. README "Offline" and [offline-and-caching.md](../docs/architecture/offline-and-caching.md) say the cleanup needs the sign-in page to load online with JavaScript on, and what happens otherwise. No schema, route or permission change.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,186 of 1,186 passed. New assertions in `tests/integration/website.test.js` (preview is `no-store`; a signed-out visitor gets `private, no-cache`) and a new case in `tests/integration/appearance.test.js` (a signed-in person's `/css/custom/<key>.css` is still `public, max-age=…, immutable`). Signed-in file and ICS downloads were already covered: `tests/integration/files.test.js` ("downloads are not kept in the browser cache, and large files arrive whole") and `tests/integration/appointment-ics.test.js` (status 200, `text/calendar`, `no-store`).
- **Not verified:** Back after sign-out in a real browser.

#### REQ-077: Booked vendors get their standard tasks; a planner's default wedding template

- **Source:** the owner's project thread "Generate vendor tasks automatically" (2026-12-05), the non-AI part of REQ-003. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-05 (branch `claude/project-thread-okixzg`).
- **Objective:** When a vendor becomes Booked, add its standard checklist tasks (deposit, final payment, confirm arrival time) dated from the wedding day; when a lead is booked, start the wedding from the planner's default template. No AI.
- **Implementation:** `BOOKED_VENDOR_TASKS` and `VENDOR_TASK_CATEGORY` in `src/constants.js`; `bookedVendorTasks` in `src/utils/vendor-tasks.js` (deposit 7 days after booking, final payment 30 days and arrival 7 days before the wedding; never before today or after the wedding day; none once the wedding is over; only the deposit is dated without a wedding date); `addBookedVendorTasks` in `src/controllers/vendors.js`, called by add, edit, the status button and accepting a proposal at its amount, only when the status changes to Booked (the vendor UPDATE returns the previous status); `addTasksIfMissing` in `src/models/checklist.js` skips texts the checklist already has. Default template: migration `043_default_template.sql` (`users.default_template_id`, cleared when the template is deleted); `findDefaultTemplate`, `setDefaultTemplate` in `src/models/templates.js`; `POST /templates/:id/default` (planner); `chosenWeddingTemplate` in `src/controllers/templates.js` preselects it on "Book" and "Add a client wedding" and uses it when the form sends no choice ("An empty wedding" still means empty).
- **Verification:** `npm test` with `TEST_DB_URL` on a disposable local PostgreSQL 16: 710 of 710 passed (691 before). New: `tests/unit/vendor-tasks.test.js`, `tests/integration/vendor-tasks.test.js`, `tests/integration/default-template.test.js`. ESLint and Prettier pass on `src` and `tests`. Checked by hand at 390 px wide in Chromium (vendors flash, checklist, templates page; no console errors). Not checked: the Spanish, French and Portuguese wording by a native speaker.
- **Outcome:** Booking a vendor says how many tasks it added; tasks are ordinary checklist tasks people can edit or delete. Follow-ups: CLD-051.

#### CLD-002: Appointments and calendar events that end after midnight

- **Source:** `actions.md` (origin PR #24); picked up at the owner's request in the project thread on 2026-12-08. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-sua5t0`, pending merge).
- **Objective:** An appointment such as a rehearsal dinner from 10 PM to 12:30 AM was refused as "end before start". Accept it, as the event-day schedule already does.
- **Reproduced on `main` (`1dbb3cc`):** `validateAppointment` returned `schedule.endBeforeStart` for 22:00 to 00:30, and the `appointments_times_check` and `calendar_events_times_check` constraints (migrations 022 and 036) would also have refused the row.
- **Implementation:** the schedule's overnight rule moved to `endsTooLate` in `src/validators/common.js` and is shared by `validateScheduleItem` and `validateAppointment` (and so `validateCalendarEvent`): an earlier end time is the next day, up to 12 hours after the start, else `schedule.endTooLate`. Migration `046_overnight_appointments.sql` loosens both checks to "an end time needs a start time". `src/utils/ics.js` puts such an end on the next day by shifting the wall-clock time a whole day before converting from `APP_TIME_ZONE` (right across DST changes), which covers the `.ics` download and the calendar feed. The appointment list shows "(next day)", as the schedule does. The now unused `schedule.endBeforeStart` was removed from all four languages.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 813 tests, all pass. New tests fail on `main` and pass here: "appointment and calendar event end times" in `tests/unit/validators.test.js` (22:00 to 00:30, 23:59 to 00:00, the 12-hour limit, same-day and missing start unchanged), two cases in `tests/unit/ics.test.js` (UTC next day; New York New Year's Eve, the November fall-back and March spring-forward nights, Tokyo east of UTC), "runs past midnight" in `tests/integration/appointments.test.js` (saved, "(next day)" shown, `.ics` DTEND on the next day, an 18:00 to 17:00 typo still refused with the message, the database still refuses an end without a start) and "a personal event can run past midnight" in `tests/integration/calendar-events.test.js`.
- **Not verified:** a browser check of the form (the change is server-side; the page markup is covered by the integration test); the calendar agenda shows start times only, so it needed no change.
- **Outcome:** Appointments and calendar events follow the same overnight rule as the schedule. Related open work: CLD-003 (an appointment stays under "Coming up" until the end of its start day).

#### REQ-078: Confetti stacks on quick successive ticks; the notice clears sooner

- **Source:** the owner's feedback in the project chat (2026-12-08), project thread "Stack confetti on quick completions". **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-so3h75`, pending merge).
- **Objective:** Ticking many tasks quickly showed confetti on only half the screen. Quick successive ticks should stack the confetti, and the notice fading at the top should go faster so the person can keep ticking.
- **Root cause:** the small burst hid spans 10 to 18, and the first nine all sit at 2% to 46% of the width, so every non-milestone burst was in the left half.
- **Implementation:** `src/utils/celebrate.js`: `nextStreak` (a tick within `STREAK_WINDOW_MS` = 8 s of the last one in the same wedding grows the streak, up to `MAX_STREAK` = 5; kept as `req.session.tickStreak`), `flashDurationFor` (4 s, then 1 s less per quick tick, never under 1 s), and `takeCelebration` now returns `bursts` and `flashMs`. `processToggleTask` in `src/controllers/checklist.js` records the streak. `partials/celebrate.ejs` renders one confetti layer per burst and `data-flash-ms`, which `public/js/app.js` uses for the notice's fade time. `public/css/main.css`: the small burst shows the odd spans (2% to 93% of the width), extra layers are mirrored or shifted and slightly later, and pieces fall the full screen height (was 70%). Reduced motion still hides all confetti. Interpretation: "the item fading from the top" is the success notice.
- **Verification:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 857 tests, all pass. New: "quick successive ticks" and "confetti layout" (regression: the small burst reaches across the width; fails on the old CSS) in `tests/unit/celebrate.test.js`; "quick successive ticks stack the confetti and clear the notice sooner" in `tests/integration/celebrate.test.js` (bursts 1 to 5 then capped, notice 4 s to 1 s, a pause past the window starts again). Checked in Chromium at 1280 px and on an iPhone 13 profile: pieces span the width (9 to 54 visible), no horizontal overflow, no console errors; the notice was gone 1.6 s after the fourth quick tick; with reduced motion no confetti shows. Not checked: Safari or a real phone.
- **Outcome:** Related, separate work in this batch: the notice no longer shifting the page, and the page keeping its scroll position after a tick, are other threads.

#### CLD-024: Calendar feed options

- **Source:** calendar feed follow-up (`/calendar/feed/:token.ics`). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-024-feed-options`, pending merge).
- **Objective:** choose what the feed includes (for example only appointments), and one feed per wedding.
- **Implementation:** `readFeedOptions` and `feedQuery` (`src/validators/calendar.js`, `FEED_KINDS`); `showCalendarFeed` (`src/controllers/calendar-events.js`) filters by `?kinds=` and passes `?wedding=` to `findCalendarEntries`, which already limits it to the owner's weddings; the Calendar page (`src/views/calendar.ejs`, `feedLinks` in `src/controllers/calendar.js`) has a GET form with a checkbox per kind and a wedding picker (shown with more than one wedding; vendor memberships left out) that rebuilds the link. No new token or schema: one secret serves every narrowed link, and making a new link ends them all. New keys in all four languages. Docs: integrations-and-notifications.md ("Calendar exports").
- **Verification evidence:** two new tests in `tests/integration/calendar-feed.test.js` (kinds filter, unknown kinds, a wedding the owner is not in gives an empty feed, one wedding leaves out personal events, a malformed id is ignored; the form starts fully ticked, rebuilds the https and webcal links with the choices, keeps them selected, and a newly joined wedding's feed has its dates); `npm run check` with a disposable test database.
- **Not verified:** subscribing to a narrowed link in Google, Apple or Outlook Calendar (owner device check).
- **Outcome:** planners and couples can subscribe to only the part of their calendar they want, including one feed per wedding.

### Guests, vendors and collaboration

#### CLD-009: Hotels say when more guests are placed than rooms held

- **Source:** PR #32 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** a hotel block with more guests placed in it than rooms held gave no sign.
- **Implementation:** `src/views/hotels.ejs` shows a notice under "guests staying" when a block has a room count and more guests than rooms ("More guests (3) than rooms held (2). Check who is sharing, or ask the hotel for more rooms."; new key `hotels.overRooms`, all four languages). It is a hint, not a limit: guests often share rooms, so placing them is never refused.
- **Verification evidence:** `tests/integration/hotels.test.js` checks the notice with 2 guests in 1 room, and none with 2 rooms or no room count. `npm run check` results are in the pull request.

#### CLD-013: Expired proposals say so in words

- **Source:** PR #35 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** a received proposal whose "valid until" date has passed was shown only in red; colour alone does not tell everyone.
- **Implementation:** `src/views/vendor.ejs` and `src/views/vendor-compare.ejs` show "Expired on {date}" (new key `proposals.expiredOn`, all four languages) instead of "Valid until {date}" for a received proposal past its date, still in red. Accepted and declined proposals keep "Valid until".
- **Verification evidence:** `tests/integration/vendor-proposals.test.js` checks both pages and that an accepted proposal is not called expired; its earlier "Valid until" check now uses 2036 so it does not turn into "Expired on" after 1 February 2027. `npm run check` results are in the pull request.

#### CLD-005: A proposal's file deleted mid-send gives a message

- **Source:** PR #24 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** when a vendor's file is deleted after the proposal form's file check but before the proposal is saved, show a message on the form instead of an error page.
- **Implementation:** `processNewProposal` in `src/controllers/proposals.js` catches the foreign key violation (`PG_ERRORS.FOREIGN_KEY_VIOLATION`) from `createProposal` when a file was chosen and re-renders the form with status 400, the typed values kept and the file choice cleared, under the new key `proposals.fileGone` (all four languages).
- **Verification evidence:** `tests/integration/vendor-proposals.test.js` reproduces the race with a test-only trigger that deletes the file during the insert, and checks the 400, the message, the kept title and that nothing was saved. `npm run check` results are in the pull request.
- **Not verified:** in a browser.

#### REQ-038: Role-based collaboration for planners, assistants, couples and vendors

- **Source:** `notes.txt` "Partly done" (marked done). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #26).
- **Objective:** Owner, editor (assistant), client, viewer and vendor roles; a vendor sees only their own page, the schedule (details only on their own items), the layout and their appointments; never guests, money, tasks or other vendors.
- **Evidence:** `ROLE_RANK` in `src/middleware/wedding.js`; `tests/integration/vendor-role.test.js` (including "every other wedding page and action is not found for a vendor"); `tests/integration/collaboration.test.js`.
- **Limitation:** a full role-by-role permission audit was never recorded: see CLD-046 and QA-003.
- **Note 2026-12-07:** the audit is now done and tested; see the CLD-046 record below.

#### REQ-047: Vendors see real seating table names on the venue layout

- **Source:** `notes.txt` follow-ups of PR #26 (the owner's call). **Owner:** Engineer (decision), Claude (implementation). **Final status:** Completed as decided: keep real names. **Completed:** 2026-11-29 (PR #26).
- **Evidence:** `tests/integration/vendor-role.test.js` ("the venue layout, read-only").

#### REQ-039: Configurable reminders for meetings, deadlines, payments and unanswered questions

- **Source:** `notes.txt` "Partly done" (marked done). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #25).
- **Objective:** Email summary; each person chooses daily or Monday, 1 to 30 days ahead, and which kinds.
- **Evidence:** route `/settings/reminders`; `src/models/reminders.js`; `scripts/send-reminders.js`; `tests/integration/reminders.test.js`; `tests/integration/reminder-choices.test.js`.
- **Limitation:** no email is sent until the owner configures SMTP and the cron job (ENG-001).

#### REQ-048: Guest RSVP page with private links

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #28).
- **Evidence:** routes `/rsvp/:token`, `/guests/:id/rsvp-link`, `/guests/rsvp-links`, `/guests/rsvp-settings`; `tests/integration/rsvp.test.js`.
- **Outcome:** Per guest, not per household.

#### REQ-049: Guest import from a spreadsheet

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #29).
- **Evidence:** routes `/guests/import`, `/guests/import/confirm`; `tests/integration/guest-import.test.js`; `tests/unit/guest-import.test.js`.
- **Outcome:** Paste only; no file upload.

#### REQ-050: Public wedding website

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #30).
- **Evidence:** routes `/w/:slug`, `/website`; `tests/integration/website.test.js`.

#### REQ-051: Gift and thank-you tracker

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #31).
- **Evidence:** routes `/gifts`, `/gifts/:id/thanked`; `tests/integration/gifts.test.js`. No amounts are stored, by design.

#### REQ-052: Hotel room blocks

- **Source:** `notes.txt` New ideas. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-30 (PR #32).
- **Evidence:** routes `/hotels`, `/hotels/:id/guests`; migration `029_hotel_blocks.sql`; `tests/integration/hotels.test.js`.
- **Open follow-ups:** CLD-009, CLD-010.

#### REQ-026: Playground (private trial wedding without signing up)

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #23).
- **Evidence:** routes `/try`, `/start`; `src/models/trials.js`; `scripts/cleanup-trials.js`; `tests/integration/trial.test.js`.

#### REQ-087: Each song row is just Spotify's player

- **Source:** the owner's improvement list, 2026-12-08 ("the music list should just use the iframe, remove the outside portion and just keep the reordering and deletion next to each iframe"); [music spec](future/2026-12-08-music-playlists.md) M3 and M4. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/req-087-player-rows`, pending merge).
- **Objective:** each song row is Spotify's embed with ↑, ↓ and Remove beside it (under it on phones), no separate cover, title, artist or "Preview"; a hint that signing in to Spotify Premium in the player plays whole songs (no in-app sign-in, owner decision 2026-12-08).
- **Implementation:** `src/views/music.ejs` rows hold only `iframe.track__player` (80 px, `loading="lazy"`, `title` "Spotify player for {name}") and the existing reorder and Remove forms, still in an `<ol>`; `.track__player` in `public/css/main.css` replaces the `.track__preview` styles; `music.preview` removed and `music.previewOf` replaced by `music.playerFor` in all four languages. The existing `music.playerHint` above the playlists already says Premium in this browser plays whole songs. The section player and search results are unchanged.
- **Verification evidence:** `tests/integration/dj.test.js` checks a row starts with the named player, no preview remains and the Premium hint shows; `npm run check` with a disposable test database. In Chromium at 1200 px and 390 px: controls beside the player, and under it on the phone (the players themselves were blank, since this environment cannot reach open.spotify.com).
- **Not verified:** the players with real Spotify content, and a screen reader on the list.
- **Outcome:** the song list is the players themselves. Without a connection to Spotify a row shows no song name on screen (the name stays in the player's accessible title), as the spec accepted.

#### REQ-028: DJ page with songs from Spotify links

- **Source:** `notes.txt` Done. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-11-29 (PR #23).
- **Evidence:** routes `/music`, `/music/links`, `/music/tracks`; `tests/integration/dj.test.js`.

#### REQ-085: Song search shows results while typing

- **Source:** the owner's improvement list, 2026-12-08; [music spec](future/2026-12-08-music-playlists.md) M1. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/req-085-live-song-search`, pending merge).
- **Objective:** the song search shows results while the person types (debounced, two or more characters), keeps the submit form for use without JavaScript, and a Spotify 429 points to "add by link".
- **Implementation:** GET `/music/search?q=` (`member`, `searchLimiter`) renders only the new partial `src/views/partials/music-results.ejs`, the same list `/music` shows, with `return_to` set to `/music?q=…` so its add forms come back to the full page; `[data-live-search]` in `public/js/app.js` (350 ms pause, 2 characters, earlier requests aborted, results in an `aria-live` region, the address updated with `history.replaceState`); `searchTracks` in `src/services/spotify.js` answers the same search from memory for 5 minutes (200 searches at most, no personal data); a 429 from Spotify shows the new `music.searchBusy` message in all four languages. Docs: integrations-and-notifications.md.
- **Verification evidence:** new test in `tests/integration/services.test.js` (the form's hooks, the fragment's results, CSRF field and `return_to`, the cache, empty and too-long searches, the 429 message on the fragment and the full page, signed-out refused); `npm run check` with a disposable test database. In Chromium with a faked Spotify: one character sends nothing, typing "perf" shows its results with one request, the address becomes `/music?q=perf`, and no console errors.
- **Not verified:** a screen reader announcing the results, and the live search against the real Spotify API (quota behaviour is unpublished).
- **Outcome:** songs can be found as they are typed without spending Spotify's quota on every keystroke, and the page still works without JavaScript.

#### CLD-046: Role-by-role permission matrix and cross-planner isolation audit

- **Source:** QA-003 (the AI reviewer's walkthrough) and the advisor's P0 "Test organization and role permissions". **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-07 (branch `claude/project-thread-va7f8m`, pending merge).
- **Objective:** write down what each role (owner, editor, client, viewer, vendor) can access, edit, delete and invite; prove that a couple never gets planner-level permissions and that no planner reaches another planner's clients, budgets, vendors, documents or messages.
- **Implementation:** the matrix is in [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md) ("Roles"), now with the rule that only `POST /settings/leave` is open to every member. The role guards built by factories in `src/middleware/wedding.js` carry names (`requireWeddingRole:owner`, `requireDecisionRight:ask`, `requireInvoiceRight:manage` and so on) so the route table can be read by tests; no behaviour changed. New `tests/integration/role-matrix.test.js` (8 tests): every wedding route carries the rule the matrix gives it (owner, decision and invoice routes pinned by hand); an editor, a client and a viewer in a planner wedding are refused every route outside their role with the wedding's real ids and a filled-in form, and nothing in the wedding, its team's accounts or its invoices changes; a couple gets 404 from every planner-only route and creates nothing; a second planner cannot switch into or open the first planner's wedding; the second planner requests every signed-in route (about 225) with the first planner's ids in each `:id` and in forged form fields (`wedding_id`, `vendor_id`, `guest_id`, ...), and no page shows the first planner's data, no request errors, and a fingerprint of every row the first planner's wedding, team and accounts own is unchanged; calendar, search, planner, leads, library, templates, time and activity pages show nothing of the other planner.
- **Findings:** no leak, privilege escalation or server error was found. Every refused request answered 302 (role message), 400 or 404.
- **Verification evidence:** **VERIFY** Each new check was also shown to fail on a planted fault: a gift delete without `wedding_id`, a hotel lookup without `wedding_id` (both caught by the cross-planner sweep), and the `owner` chain weakened to editors (caught by the pinned rules).
- **Not covered:** a lapsed planner's read-only access (covered by `billing.test.js` and `invoices.test.js`), vendors (covered by `vendor-role.test.js`), public token links (the token is the authority; `route-access.test.js` and each feature's tests), and database-level constraints for same-wedding links (CLD-007, CLD-010).

#### CLD-008: Per-vendor limits for uploads and proposals

- **Source:** PR #26 review follow-up. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-008-vendor-limits`, pending merge).
- **Objective:** stop one vendor from using up the wedding's shared limits.
- **Implementation:** proposals were already capped at `MAX_PROPOSALS_PER_VENDOR` (20) per vendor under a row lock (`addProposal`, `src/models/proposals.js`); verified, no change. New `MAX_VENDOR_FILES_MB` (50, a fifth of the wedding's 250 MB) in `src/constants.js`: `addFile` (`src/models/files.js`) refuses an upload by a vendor member when what that vendor's members uploaded to the wedding would pass it, under an advisory lock per vendor; the planner's own files on the vendor page do not count, and planners are held only to the wedding and per-person limits. New message `files.vendorFull` in all four languages (vendors cannot delete files, so it asks the planner). Docs: authorization-and-tenancy.md ("Files").
- **Verification evidence:** new test in `tests/integration/vendor-role.test.js` (a planner's 50 MB on the vendor page does not block the vendor; the vendor's own 50 MB does, with the message and no row stored; the planner can still upload), confirmed to fail with the check switched off; `npm run check` with a disposable test database.
- **Not verified:** two vendor members uploading at the same moment (the lock follows the same pattern as the wedding and per-person limits, whose race test is in `files.test.js`).
- **Outcome:** a vendor can no longer fill a wedding's file storage.

#### CLD-006: Accepting a proposal declines the others; vendor holds in reminders

- **Source:** PR #24 review follow-up. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-006-proposal-accept`, pending merge).
- **Objective:** when a proposal is accepted, decline that vendor's other open proposals, and remind people about availability holds that are ending or have ended.
- **Implementation:** `acceptProposal` (`src/models/proposals.js`) declines the same vendor's other `received` proposals in the same wedding, in the accept transaction. `src/models/reminders.js` adds a `holds` group (vendors with `availability = 'hold'` whose `hold_until` falls within the window or has passed, skipping counted and paid statuses), sent with the tasks choice so no new setting or migration was needed; `src/services/reminders.js` renders them (ended holds marked overdue). New keys `reminders.holds`, `reminders.holdEnds`, `reminders.holdEnded` in all four languages. Docs: integrations-and-notifications.md (reminder emails), financial-calculations.md.
- **Verification evidence:** new tests in `tests/integration/vendor-proposals.test.js` (other quotes of the same vendor declined, another vendor's left alone), `tests/integration/reminders.test.js` ("vendor holds (CLD-006)": ending, ended, booked and out-of-window holds) and `tests/unit/reminder-message.test.js` (hold lines); `npm run check` with a disposable test database.
- **Outcome:** accepting a quote leaves no stale open quotes for that vendor, and holds no longer lapse unnoticed.

### Small follow-ups from earlier reviews (PR #20)

All completed 2026-11-27 (PR #20), owner Claude, evidence static as described above.

- **REQ-040:** Planner dashboard date filters use `APP_TIME_ZONE` (`src/utils/today.js`, `todayIso()`).
- **REQ-041:** A vendor rating can be cleared (route `/vendors/:id/rating/clear`).
- **REQ-042:** Wrap-up tasks are not added again by a member using another language (`tests/integration/wrapup.test.js`).
- **REQ-043:** Progress badge panel closes with Escape, a click outside, or 8 seconds without the pointer over it (`public/js/app.js`).
- **REQ-044:** Each milestone's big confetti plays once per wedding (`tests/integration/celebrate.test.js`).
- **REQ-045:** A failed upload from a vendor page shows the error there; `.docx` and `.xlsx` must contain a Word or Excel document without macros (`tests/unit/file-types.test.js`, `tests/integration/files.test.js`).
- **REQ-046:** Library: names unique without regard to capitals, at most 30 questionnaires per wedding, a chosen answer can be cleared, a warning instead of overwriting a partner's answers, long messages suggest Copy (`tests/integration/library.test.js`).

### Planner business, billing and legal

#### CLD-057: Email log kept 12 months

- **Source:** Claude's decision on SHR-007 (2026-12-07; the owner delegated it). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19.
- **Objective:** delete `email_log` rows older than 12 months in the daily reminders run, and say so in the privacy text.
- **Implementation:** `purgeOldEmailLogs(today)` in `src/models/email-log.js` (rows created before `today` minus `EMAIL_LOG_RETENTION_MONTHS`, a new constant in `src/constants.js`), called by `scripts/send-reminders.js` after the reminders and trial notices, also when SMTP is not set up. `legal.privacy.keep.body` gained a sentence in all four languages and `LEGAL_UPDATED_ON` moved to 2026-12-19. Dedupe keys belong to one event (a billing period, a trial's last day) whose retries come within days, so removing year-old keys sends nothing twice. Event emails stay on by default (unchanged). Recorded in [integrations-and-notifications.md](../docs/architecture/integrations-and-notifications.md); its row in the notes.md roadmap table was removed.
- **Verification evidence:** `tests/integration/email-log.test.js` (a row older than 12 months goes, one exactly 12 months old and a recent one stay, a second run deletes nothing). `npm run check` results are in the pull request.
- **Not verified:** a real run of `npm run reminders` on Render (needs the owner's cron job, ENG-001); the privacy wording by a lawyer (ENG-007).

#### CLD-081: Business view upgrade message names the business view

- **Source:** PR #101 (REQ-090) review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-17.
- **Objective:** a Solo planner sent to `/billing` from the business view is told the business view needs Professional or Agency, not that the lead pipeline does.
- **Implementation:** `requireFeature('business', 'billing.needsBusiness')` in `src/routes/index.js`; the new key `billing.needsBusiness` in all four languages. Noted in [billing-and-entitlements.md](../docs/architecture/billing-and-entitlements.md).
- **Verification evidence:** `tests/integration/billing.test.js` checks that a Solo planner sent from `/business` sees "The business view is part of Professional and Agency." and not the lead pipeline message; `tests/unit/i18n.test.js` checks the key in every language. `npm run check` results are in the pull request.
- **Not verified:** the Spanish, French and Portuguese wording by a native speaker.

#### REQ-062: Leads pipeline

- **Source:** `notes.txt` gap analysis 1. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #45).
- **Objective:** Pipeline at `/leads` with stages and follow-up dates; Book creates the client wedding from the lead.
- **Evidence:** routes `/leads`, `/leads/:id/book`; `src/models/leads.js` (`bookLead`); `LEAD_STAGES` in `src/constants.js`; `tests/integration/leads.test.js`.
- **Open follow-ups:** CLD-028.

#### CLD-027: Inquiry form review leftovers

- **Source:** PR #46 review (REQ-063). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (the last item, bulk delete, on branch `claude/cld-027-bulk-delete-leads`, pending merge; the rest in the earlier CLD-027 pull request, 2026-12-19).
- **Objective:** close the inquiry form review: spam limits that hold under concurrency, kind handling of old links and repeats, safe `mailto:` links, tests, and a way to clear junk form leads in one go.
- **Implementation:** earlier pull request: the daily cap counted under a lock on the planner's row; the per-address limit counts per address and form, skips failed posts and is 30 an hour, and the view limiter has its own message; a post to a replaced or closed link shows what was typed (404, `inquiry-gone`); `mailtoHref` encodes `?`, `&`, `#` and `%`; the same inquiry within a minute is one lead and one email; the trap field is `fp_extra` and trapped posts are logged. This pull request: a tick box on each form inquiry that was never booked (`src/views/leads.ejs`, linked to one form by its `form` attribute, so it works without JavaScript) and a "Delete selected inquiries" button with a confirmation; `POST /leads/delete-selected` (`planner` chain, `leads` feature), `readLeadIds` (`src/validators/leads.js`), `deleteFormLeads` (`src/models/leads.js`, the rule enforced in SQL), `LEAD_BULK_DELETE_MAX` (200) in `src/constants.js`. New keys in all four languages. Note in [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md) "Leads".
- **Verification evidence:** `tests/integration/leads-bulk-delete.test.js` (6 tests: tick boxes only on unbooked form inquiries; no form when nothing can be ticked; ticked ones deleted, others kept, counts in the flash; typed-in, booked, wedding-linked and another planner's leads survive forged ids; the filter is kept, more than the maximum is refused, no CSRF token is refused; a couple gets 404 and a visitor is sent to sign in). `vendor-role.test.js` lists the new account route. In a browser (Playwright, desktop with JavaScript and 390 px without): the boxes, the confirmation and the deletion. `npm run check` with a disposable test database.
- **Not verified:** native-speaker review of the new Spanish, French and Portuguese text.
- **Outcome:** the inquiry form review is closed; a planner clears spam inquiries in one step.

#### CLD-028: Leads review leftovers

- **Source:** PR #45 review (REQ-062). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19 (branch `claude/cld-028-leads-leftovers`).
- **Objective:** Finish the leads review's small items: a one-link dashboard card, shared limits, fuller booked details, no "Open wedding" for a wedding the planner has left, no "Moved" when nothing moved, empty stages that take less room on phones, one gender in the Spanish stage names, and the missing tests.
- **Implementation:** `src/views/planner.ejs` (the "leads to follow up" card is one `stat-card--link`); `WEDDING_NAME_MAX` moved to `src/constants.js` (re-exported by `validators/weddings.js`) and used for `LEAD_LIMITS.name`, with `LEAD_LIMITS.email = EMAIL_MAX` feeding the email `maxlength` (`partials/lead-fields.ejs`); `src/views/lead.ejs` booked details show the wedding date and budget and keep the notes' line breaks (`preserve-lines`); `in_wedding` in `LEAD_COLUMNS` (`src/models/leads.js`) hides "Open wedding" on the lead page and board once the planner is no longer a member; `processLeadStage` (`src/controllers/leads.js`) redirects without a flash when the stage is unchanged; empty stages carry `lead-stage--empty` and shrink to their heading below 40rem (`public/css/main.css`). Spanish stage names and the booked flash are masculine, like "cliente potencial" ("Contratado", "Perdido"). Note in [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md) "Leads". No schema or route change.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,191 tests, 1,190 passed on the first run; the one failure was the new template test hitting the founding flash, fixed by booking a lead first, and `tests/integration/leads.test.js` then passed 18 of 18. New cases in `tests/integration/leads.test.js`: same-stage move says nothing and changes nothing; name and email `maxlength` match the constants and an over-long name is refused; the dashboard card is one link; a lost lead with today's follow-up is never due; founding flash on the first booking; booked details (date, budget, line breaks) and editing a booked lead gives 404; no `budget_limits` row without a budget; another planner's `template_id` starts an empty wedding with the "could not be found" flash; no "Open wedding" once the planner has left the wedding.
- **Not verified:** the phone layout in a real browser, and native-speaker review of the Spanish change.

#### REQ-063: Public inquiry form that creates leads

- **Source:** `notes.txt` gap analysis 1. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PRs #46 and #47).
- **Evidence:** route `/inquire/:key`, `/leads/form`; `createFormLead`, `INQUIRY_DAILY_LIMIT`; hidden trap field (`inquiry.ejs`); `tests/integration/inquiry.test.js`.
- **Outcome:** Spam controls: trap field, per-address limit, 50 a day per planner. Open follow-ups: CLD-026, CLD-027.

#### REQ-064: Stripe billing with Solo, Professional and Agency plans

- **Source:** `notes.txt` gap analysis. **Owner:** Claude. **Final status:** Completed (Agency-only features not built, CLD-018). **Completed:** 2026-12-04 (PR #49).
- **Objective:** Monthly or yearly (10x monthly), 14-day trial, then planner features read-only while couple features keep working; founding discount 40, 30 and 20 percent for planners 1 to 20, 21 to 50 and 51 to 100, applied as Stripe coupons at checkout.
- **Evidence:** `PLAN_PRICES_USD` (19, 39, 79 per month; 190, 390, 790 per year), `TRIAL_DAYS = 14`, `FOUNDING_TIERS` in `src/constants.js`; routes `/billing`, `/billing/checkout`, `/billing/portal`, `/billing/webhook`; `src/models/billing.js`; `tests/integration/billing.test.js`; `tests/unit/billing.test.js`.
- **Limitation:** Stripe account, prices and webhook configuration in production were not verified.

#### REQ-065: Calendar events and a subscription feed

- **Source:** `notes.txt` gap analysis 4. **Owner:** Claude. **Final status:** Completed (one-way only). **Completed:** 2026-12-04 (PR #48).
- **Evidence:** routes `/calendar/events`, `/calendar/sync`, `/calendar/feed/:token.ics`; `tests/integration/calendar-events.test.js`; `tests/integration/calendar-feed.test.js`.
- **Outcome:** Two-way sync is CLD-022 and CLD-023.

#### REQ-066: Homepage outcomes and pricing, Terms and Privacy pages

- **Source:** `notes.txt` signup assessment. **Owner:** Claude. **Final status:** Completed (launch settings and wording follow-ups open). **Completed:** 2026-12-04 (PR #50).
- **Evidence:** routes `/terms`, `/privacy`; `src/views/partials/legal-agree.ejs` (sign-up form link) and `footer.ejs`; `OUTCOMES` and `PLANS` in `src/controllers/home.js`; `tests/integration/legal.test.js`; `tests/integration/landing.test.js`.
- **Open follow-ups:** ENG-007, CLD-029, CLD-030, CLD-031, CLD-032, SHR-004, REQ-006.

#### REQ-076: Signup page: legal links and a truthful founding-member count

- **Source:** `notes.txt` signup assessment points 4 and 5. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #50).
- **Evidence:** `legal-agree.ejs` links `/terms` and `/privacy`; `countFoundingSpotsLeft()` feeds `spotsLeft` on the landing and register views; `start.foundingNote` string.

#### REQ-067: Invoices and client payments

- **Source:** `notes.txt` gap analysis 2. **Owner:** Claude. **Final status:** Completed (online payment, emailing, taxes and currencies open). **Completed:** 2026-12-04 (PR #51).
- **Objective:** Invoices in planner weddings from service packages or typed lines; deposit and installment schedule; payments and refunds with numbered receipts; printable invoice and receipts; void instead of delete once paid; clients read them; overdue and upcoming installments in the morning email.
- **Evidence:** routes under `/invoices`; `src/models/invoices.js`; `summarizeInvoice` in `src/utils/invoices.js`; `src/models/packages.js`; `tests/integration/invoices.test.js`; `tests/unit/invoices.test.js`.
- **Open follow-ups:** CLD-033, CLD-034, CLD-035, CLD-036, SHR-002.

#### REQ-070: Search engine readiness

- **Source:** `notes.txt` (OpenSEO audit of 2026-12-04, re-audit 2026-12-05). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PRs #54 and #55).
- **Objective:** Per-page descriptions in four languages, noindex on sign-in and sign-up steps, `/robots.txt`, `/sitemap.xml`; follow-up: robots.txt blocks only the webhook, private pages carry `X-Robots-Tag`, drafts are noindex and out of the sitemap.
- **Evidence:** `src/controllers/seo.js`; `src/views/partials/head.ejs` (description and noindex); routes `/robots.txt`, `/sitemap.xml`; `tests/integration/seo.test.js`.
- **Outcome:** The re-audit result (no warnings left, five intended noindex notes) is reported in the original note and was not re-run. Open: CLD-040, CLD-041, CLD-042, SHR-001.

#### CLD-019, CLD-034 and the email part of CLD-026: Event emails with a log of every email sent

- **Source:** actions.md CLD-019 (billing emails), CLD-034 (send the invoice by email) and CLD-026 (email the planner when an inquiry arrives); project setup proposal "Add automatic event emails". **Owner:** Claude. **Final status:** Completed (CLD-026's field picker and embeddable form stay open). **Completed:** 2026-12-05 (PR #63).
- **Objective:** One shared email service that records every email, then use it for: the planner on a new inquiry; a wedding's owners when a guest answers or changes their RSVP; whoever asked a decision when it is approved or sent back; an invoice emailed to the wedding's clients from its page; the planner when their trial ends within 3 days, a payment starts failing, or a paid subscription ends.
- **Evidence:** `src/services/email.js` (`sendLoggedEmail`, `renderEmail`, `sendInBackground`; invites and reminders go through it too); `src/services/notifications.js`; `src/models/email-log.js`, `src/models/notifications.js`; migration `042_email_log.sql` (`email_log`, `users.notify_kinds`); route `POST /invoices/:id/send` and `POST /settings/notifications`; `saveSubscription` now returns the previous status; trial notices run from `npm run reminders`. Tests: `tests/integration/email-notifications.test.js` (19 tests: escaping, recipients, opt-out, language, dedupe of repeated webhooks and daily runs, a failed delivery logged as `failed` and retried, refusals for clients, other weddings, empty and void invoices). Full suite and `npm run check` were run on 2026-12-05 against a disposable local PostgreSQL 16; see the pull request.
- **Decisions taken (recorded for review in SHR-007):** RSVP emails go to the wedding's owners only (the planner in a planner wedding), and only when the answer itself changes; decision emails go to the person who asked, if they are still an owner or editor; emails never include an inquiry's contact details or message; billing notices and invoices cannot be turned off; nothing is ever sent to playground trial accounts.
- **Not verified:** real delivery through a provider (needs SMTP, ENG-001) and how the emails look in mail apps.
- **Open follow-ups:** CLD-050, SHR-007, CLD-026 (rest).

#### SHR-002: Invoice permissions and plan feature (decided)

- **Source:** `actions.md` (REQ-067 review). **Owner:** Engineer decided. **Final status:** Decided 2026-12-07 in the project thread; the build is CLD-056.
- **Decision:** the planner decides whether their assistants may void or delete invoices; invoices become a Professional and Agency feature, like leads.

#### SHR-007: Email log retention and event email defaults (decided)

- **Source:** `actions.md` (event emails, PR #63). **Owner:** the owner delegated the choice to Claude on 2026-12-07. **Final status:** Decided 2026-12-07; the build is CLD-057.
- **Decision:** delete `email_log` rows after 12 months; event emails stay on by default with the per-person switch. Reasoning in [notes.md](notes.md) "Important decisions".

#### REQ-083: Pricing pages list exactly what each plan includes

- **Source:** the owner's improvement list in the project thread, 2026-12-08 ("make the price plans much more specific on what features are available"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-18yyp9`, pull request pending merge).
- **Objective:** Planners can see, before paying, which features each plan has, matching the limits the app enforces. Prices and plan limits unchanged.
- **Implementation:** `PLAN_COMPARISON` in `src/constants.js` (rows in four groups; a row with `feature` follows `PLAN_FEATURES`, a row with `comingSoon` is an unbuilt Agency feature, CLD-018; the file row takes `MAX_FILE_MB` and `MAX_WEDDING_FILES_MB`); `planIncludes` and `planComparison` in `src/utils/billing.js`; new partial `src/views/partials/plan-compare.ejs` (a table with one column per plan, marks read out as "Included" or "Not included") under the plan cards on the landing page and `/billing`; sharper card bullets; `.plan-compare` styles in `public/css/main.css`; 36 new and 5 reworded `billing.*` keys in all four languages. Rule in [billing-and-entitlements.md](../docs/architecture/billing-and-entitlements.md).
- **Verification evidence:** unit tests in `tests/unit/billing.test.js` (a gated row is marked exactly where `hasFeature` allows an active subscriber; every `PLAN_FEATURES` key must have a row; Agency team rows are "coming soon"; the file row uses the real limits) and every new key checked in all languages by `tests/unit/i18n.test.js`; `tests/integration/landing.test.js` and `tests/integration/billing.test.js` check the table, the lead pipeline marks (no, yes, yes) and the Spanish heading. `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 (result in the pull request). In Chromium: landing page at 1280 px and iPhone 13, no console errors and no sideways scrolling.
- **Not verified:** 200% zoom, dark theme, and the French and Portuguese tables by eye (the text is checked by tests only).
- **Outcome:** Today Solo has everything except the lead pipeline and inquiry form; Agency equals Professional until CLD-018 is built, and its team rows say "Coming soon". When CLD-056 gates invoices, the invoices row needs `feature: 'invoices'` (a test fails until it has one).

#### CLD-031: Legal text and landing wording leftovers

- **Source:** REQ-066 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-031-legal-wording`, pending merge).
- **Objective:** make the legal pages and landing say what the app does, in all four languages.
- **Implementation:** privacy "How we use it" says reminder and notification emails are on by default and can be turned off; "What we collect" names the Google profile photo and the people planners add (guests, inquiry leads); the trial paragraph uses `{days}` (`TRIAL_DAYS`, passed as `legal.trialDays`); the landing's "every deadline ... in a morning email" is softened; French says "Informations juridiques" and "organisateur" in the legal and pricing text; the governing-law sentence names "the following jurisdiction" in French, Spanish and Portuguese instead of "le droit de / las leyes de / leis de {jurisdiction}"; `legalDetails` treats a `LEGAL_CONTACT_EMAIL` that is not an email as unset; `legalDraftWarning` is logged at startup in production while the pages are a draft (`server.js`); the contact email inside section text is a `mailto:` link (`src/views/legal.ejs`, split around the address so it stays escaped). `LEGAL_UPDATED_ON` moved to 2026-12-20. README updated.
- **Verification evidence:** new tests in `tests/integration/legal.test.js` (email link inside a section, invalid email keeps the draft, trial days, reminder, photo and leads wording, no "morning email" on the landing, French wording, the startup warning); `tests/unit/i18n.test.js` lists `legal.privacy.use.body` with the legal text that names Settings in plain words; `npm run check` with a disposable test database.
- **Not verified:** a native-speaker or legal review of the changed sentences (owner).
- **Outcome:** the legal pages match the product, and production says when they are still a draft.

#### REQ-006: Planner sign-up copy follows the founding offer

- **Source:** owner decision 2026-12-07. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/req-006-signup-copy`, pending merge).
- **Objective:** the planner button reads "Claim my founding membership" while founding spots are left and "Create my free planner account" once they are gone; say what the discount applies to; "No credit card required" under the button. All four languages.
- **Implementation:** `src/views/register.ejs` (planner submit button) and `src/views/start.ejs` (planner button) switch on `spotsLeft`, the same count as `start.foundingNote`; new keys `auth.claimFounding`, `auth.createPlannerAccount`, `auth.noCardRequired`, `start.foundingApplies` ("comes off your Forever Planner subscription, on any plan, monthly or yearly, for as long as you keep your account", matching `couponFor` at checkout and the stored `founding_pct`); `.no-card-note` in `public/css/main.css`. Couples' sign-up is unchanged. Docs: billing-and-entitlements.md.
- **Verification evidence:** new test in `tests/integration/landing.test.js` (both pages with spots left and after they are gone, couples unchanged, Spanish label); `npm run check` with a disposable test database.
- **Not verified:** the pages in a browser.
- **Outcome:** the sign-up page makes the founding offer and its scope clear and stops promising it once it has ended.

#### CLD-021: Billing review leftovers

- **Source:** REQ-064 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (the last item on branch `claude/cld-021-webhook-ties`, pending merge; earlier items in the CLD-021 pull request and audit item AP-16).
- **Objective:** close the billing review: no inquiries or library changes for a Solo or lapsed planner, no duplicate Stripe customers from two checkouts, and two webhook events in the same second applied in the right order.
- **Implementation:** earlier: the public inquiry form answers 404 for a Solo or lapsed planner; a lapsed planner's library messages, questionnaires and business settings are read-only (`accountWrite`); identical checkouts share an idempotency key (AP-16). This pull request: `isSameSecondReport` (`src/models/billing.js`) spots a report made in the same second as the saved one; the webhook then reads the subscription back with `retrieveSubscription` (`src/services/stripe.js`) and saves Stripe's current state as of now (`subscriptionReport` in `src/controllers/billing.js`); if Stripe cannot be read the event is applied as before. Docs: billing-and-entitlements.md (Webhook).
- **Verification evidence:** a new test in `tests/integration/billing.test.js`: two events in the same second arriving in reverse order end in Stripe's state, the first report asks Stripe nothing, and with Stripe unreachable a tied event is still applied. It fails without the change (13 of 14) and passes with it (14 of 14). `npm run check` with a disposable test database.
- **Not verified:** against Stripe's test mode (no keys in this environment).
- **Outcome:** the billing review is closed.

#### CLD-032: Landing page compares spreadsheets with Forever Planner

- **Source:** REQ-066 follow-up. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-032-landing-comparison`, pending merge).
- **Objective:** a comparison on the landing page of managing weddings with spreadsheets versus Forever Planner.
- **Implementation:** a "Spreadsheets or Forever Planner" section between the features and pricing in `src/views/landing.ejs`: a table with five rows (guest replies, payments and deadlines, several weddings, clients and vendors, the wedding day), each claim limited to features that exist (RSVP links, payment totals and overdue flags, the morning email that can be turned off, the planner dashboard and calendar, roles and vendor pages, day-of mode with its offline copy). Rows from `SPREADSHEET_COMPARISON` in `src/controllers/home.js`; `landing.compare*` keys in all four languages; `.landing-compare` styles in `public/css/main.css`, which stack each row with labelled answers on screens under 40rem instead of scrolling sideways.
- **Verification evidence:** new test in `tests/integration/landing.test.js` (heading, column and row headers, five rows, Spanish heading); `tests/unit/i18n.test.js` checks the keys in every language; `npm run check` with a disposable test database. In Chromium at 1280 px and 390 px wide: the table, and the stacked layout on the phone.
- **Not verified:** dark theme, 200% zoom, a screen reader on the stacked phone layout, and the French, Spanish and Portuguese text by eye.
- **Outcome:** visitors see what changes when they move from spreadsheets, in their language.

#### CLD-036: Invoice review leftovers

- **Source:** PR #51 review. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20.
- **Objective:** finish the invoice review: reminders for invoices without a schedule, and the issuer's name and email kept as issued.
- **Implementation:** earlier pull requests (2026-12-19 and 2026-12-20): deleting a mistaken refund on a void invoice, a receipt's balance as of its payment, 404 for deleting a missing item, refunds above what was paid refused, overpayment and over-refunding flagged, invoice row locks for adds and deletes, and `/activity` leaving hidden invoice entries out in the query. This pull request: migration `060_invoice_due_issuer.sql` adds `invoices.due_on` (owner decision 2026-12-20, relayed via project chat: 30 days after the issue date unless the planner picks a day, `INVOICE_DUE_DAYS`) and `issuer_name`/`issuer_email`, copied from the planner in `createInvoice` and never read live again. The invoice form and edit form take an optional due date, never before the issue date (`validateInvoice`); the invoice shows it when there is no schedule; `invoiceItems` in `models/reminders.js` lists the balance of an invoice with no installments as due that day. Existing invoices get `issued_on + 30` and today's issuer details.
- **Verification evidence:** two new tests in `tests/integration/invoices.test.js` (the default and chosen due dates, the before-issue refusal, clearing it on edit, the reminder window and overdue flag; an invoice keeping "Pat Plans" and the old email after the planner renames, and a new invoice taking the new details). Test inserts of invoices in five other files now give `due_on`. `npm run check` passed.
- **Not verified:** the forms in a browser and in the other three languages; the migration against production data.
- **Outcome:** couples are reminded of invoices without a payment schedule, and an invoice keeps the name and email it was sent with.

### Menu, settings and account

#### CLD-094: Settings > Menu fits a phone screen

- **Source:** QA-014 (UX audit, 2026-12-08), then the owner's screenshot in the project chat, 2026-12-09 ("the Name, Group and Position table runs off the right edge of the card"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** on a phone every control of Settings > Menu is visible without sideways scrolling, in all four languages, with or without JavaScript.
- **Implementation:** under 40rem each row of the page table in `src/views/settings-navigation.ejs` becomes a block (CSS grid in `public/css/main.css`): the page's name, then Name and Group, Position and Show, Pin and Shortcut, each under its column name (`.nav-settings__cell-label`, `aria-hidden`, since every control keeps its own "Name for Checklist" label); checkboxes are 24 px in a 44 px row. Wider screens keep the table. No change to fields, names or saving.
- **Verification evidence:** `tests/integration/nav-settings.test.js` (six column names per page row); Chromium at 390 px (iPhone 13 emulation, French) and 1280 px: no sideways scroll on the page or inside any group. `npm run check`: see the pull request.
- **Not verified:** a real phone, Safari.

#### REQ-093: New default menu groups, with a Style group

- **Source:** the owner in the project chat, 2026-12-09: "reorganizing what pages go in what groups by default". **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-21.
- **Decision:** the owner chose "Add a 6th group, Style" on a card (2026-12-21) over moving pages within the five groups or keeping them.
- **Implementation:** `NAV_GROUPS` in `src/constants.js`: a new `style` group (Website, Colours, Music, Inspiration) between Guests & venue and Event day; Event day keeps Schedule and gains Layout (from Guests & venue); Files moves to Planning, after Decisions. Group name `nav.group.style` in all four languages (Style, Estilo, Style, Estilo); default icon `palette` (`DEFAULT_NAV_ICONS`). No page or group id was renamed. People's saved arrangements are kept: a page someone placed (every page, once Settings > Menu was saved) stays where they put it, and the new group stays empty and hidden for them until they move a page into it. Default shortcuts follow the new groups (Style pages get S1…, Files P6, so later Planning pages move up one), except where a person typed their own.
- **Verification evidence:** `tests/unit/nav.test.js` (default groups and order, default shortcuts including S and E, icons, and a test that choices saved before Style keep every page where it was); `npm run check` results are in the pull request.
- **Not verified:** real phones; the minimized rail and the Style group menu were checked in Chromium at 1280 px (a couple with no planner pages).

#### REQ-096: Hide menu shortcuts on phones

- **Source:** the owner in the project chat, 2026-12-09, through the design review: "On mobile, hide features that can't be used, such as keyboard shortcuts." **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** a phone or tablet without a mouse or trackpad does not show the menu shortcut settings, and saving Settings > Menu there leaves the person's shortcuts as they were.
- **Decision made by Claude, open to the owner:** "can't be used" is detected with `(hover: none) and (pointer: coarse)` (touch-only screens). A tablet with a trackpad, or a narrow desktop window, still shows them, since a keyboard cannot be detected. Hints that mention the keyboard as one of two ways (Settings arrangement, venue layout) were left as they are.
- **Implementation:** a `.keyboard-only` class in `public/css/main.css`, on the Shortcut column, its fields, the "Use keyboard shortcuts" box and its hint in `src/views/settings-navigation.ejs`. Hidden fields still post, so nothing is lost. No change to saving, the header or `nav-shortcuts.js`.
- **Verification evidence:** `tests/integration/nav-settings.test.js` (markup); Chromium with iPhone 13 and iPad emulation (hidden; a renamed page saves and shortcuts stay on) and with a mouse at 390 and 1280 px (shown).
- **Not verified:** real phones and tablets, Safari.

#### REQ-068: Side header with a hide and show button

- **Source:** `notes.txt` gap analysis. **Owner:** Claude. **Final status:** Completed, then superseded in behaviour by REQ-071. **Completed:** 2026-12-04 (PR #52).
- **Evidence:** `.site-header--side` styles; `tests/integration/side-header.test.js`.
- **Outcome:** The "choice kept on the account" no longer applies: see REQ-071 and CLD-037a.

#### REQ-069: Customize the menu in Settings

- **Source:** `notes.txt` gap analysis. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #53).
- **Objective:** Hide, rename, move, reorder and pin pages; rename and reorder groups; keyboard shortcuts ("g" then a key); reset.
- **Evidence:** routes `/settings/navigation`, `/settings/navigation/reset`; `users.nav_prefs` (migration `040_nav_prefs.sql`); `tests/integration/nav-settings.test.js`; `tests/unit/nav.test.js`.
- **Open follow-ups:** CLD-038.

#### CLD-079: Menu shortcuts work with Shift, on hidden pages and on any keyboard

- **Source:** owner feedback, 2026-12-08 ("shortcuts don't seem to work as I expected"), recorded as QA-020. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08.
- **Objective:** make "g" then a page's key (Settings > Menu) do what the settings hint promises: work on any page, however the keys are typed.
- **What was wrong (reproduced in Chromium):** holding Shift for the second key, or typing "G" then "L" with Shift, did nothing, because pressing Shift on its own cancelled the "g"; a page hidden from the menu lost its shortcut although the form accepted one, because shortcuts were read from the menu's links; digit keys needed their typed character, so on a French keyboard (where the 1 key types "&") digit shortcuts never fired.
- **Implementation:** `public/js/nav-shortcuts.js` (pure key reader: modifier presses are ignored, digits come from `event.code`); `navShortcuts()` in `src/utils/nav.js` lists every page the person can open and gave a key, hidden ones included, as `data-nav-shortcuts` on the menu; `public/js/app.js` follows them; the new file is in `head.ejs` and the service worker's precache.
- **Verification evidence:** `tests/unit/nav-shortcuts.test.js` (new: Shift, Caps Lock, French and number-pad digits, timing, Ctrl/Alt/Cmd); `tests/unit/nav.test.js` (hidden page keeps its shortcut, pages the person cannot open are left out); `tests/integration/nav-settings.test.js` (hidden page's shortcut in the header, none in a vendor's menu); `npm run check` with `TEST_DB_URL`. Re-driven in Chromium: every case above now opens the page.
- **Outcome:** shortcuts are still not shown in the menu itself; the only description is the hint on Settings > Menu.

#### REQ-089: Shortcuts are two keys of the person's choosing, with a group letter and number by default

- **Source:** the owner in the project chat, 2026-12-08, after CLD-079: "I was expecting a key combo like you have with g+ but I would like the user to be able to pick both a + b", then on a decision card "Pick both keys (A then B)", then "Start each combination as the first letter of the group and a number". **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08.
- **Objective:** a shortcut is two keys pressed one after the other, both chosen by the person on Settings > Menu; every page starts with a default of its group's first letter and its place in the group (P1, M2); shortcuts saved before ("g" then a key) keep working.
- **Decisions made by Claude, open to the owner:** the letter comes from the group's name as the person sees it (their language, or the name they gave it; accents dropped), so defaults differ by language (English P, M, G, E; Spanish P, D, I, A, O). A group whose first letter an earlier group took uses the next letter of its name (English "Planner" after "Planning" is L). Places count the pages as arranged on Settings > Menu, hidden ones included; pinning does not move a page. Only a group's first nine pages get a default. A page's own keys win over any default. Because every page now has a shortcut, a "Use keyboard shortcuts" box turns them all off (WCAG 2.1.4, for screen-reader and voice users). Not held-together chords and not Ctrl/Alt combinations (browsers, systems and screen readers reserve them).
- **Implementation:** `toShortcut` in `src/validators/nav.js` (two letters or digits, typed as "GB", "g b" or "g+b"; one key is stored as "g" then it; `shortcutsOff`, read only when the form had the box); `defaultShortcuts` and `navShortcuts` in `src/utils/nav.js`; the reader in `public/js/nav-shortcuts.js` takes any first key and ignores held keys; Settings > Menu shows each default as the empty field's placeholder, new hint text and the on/off box in all four languages.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL 16, all passing. `tests/unit/nav-shortcuts.test.js` (pairs, any first key, held keys), `tests/unit/nav.test.js` (defaults, letter clashes, Spanish, renamed group, pinning, hidden pages, nine-page limit, own keys win, off, stored and typed forms), `tests/integration/nav-settings.test.js` (defaults in the header and as placeholders, own keys, off), `tests/integration/settings-autosave.test.js` (one key saved as "gb"). Chromium (Playwright): P1, M2, E1 and Shift+G Shift+1 open their pages, a chosen "a b" opens Hotels and its G5 default stops, unticking the box stops all shortcuts, no console errors.
- **Not verified:** Safari, Firefox, real non-US keyboards, screen readers, native-speaker review of the new es, fr and pt text.

#### REQ-071: Every page starts with the side menu minimized

- **Source:** `notes.txt` and the owner's raw request (REQ-075). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PRs #56 and #57).
- **Objective:** Rail view with groups closed on every page; opening lasts for that page only; works without JavaScript through `#site-nav` and CSS `:target`; Space key, Back and Forward work (#57).
- **Evidence:** `tests/integration/side-header.test.js`; CLAUDE.md "Navigation" section.
- **Outcome:** `POST /settings/sidebar` was removed and `users.sidebar_collapsed` is no longer read; dropping the column is CLD-039.

#### REQ-072: Owner can delete a wedding; other members can leave

- **Source:** `notes.txt` and REQ-075. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #58).
- **Objective:** Delete after typing the wedding's name; a wedding with invoices or anyone's logged time is kept (archive offered). Leaving already existed.
- **Evidence:** routes `/settings/wedding/delete`, `/settings/leave`; `validateDeleteWedding`; `deleteWedding`; `tests/integration/wedding-delete.test.js`.
- **Open follow-ups:** CLD-043.

#### REQ-073: Add and remove menu groups

- **Source:** `notes.txt` and REQ-075. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #60).
- **Objective:** Groups of your own (up to 10) and removal of groups with none of your pages, built-in ones included.
- **Evidence:** route `/settings/navigation/groups`; `NAV_LIMITS.customGroups`; `tests/integration/nav-settings.test.js`.
- **Open follow-ups:** CLD-044.

#### CLD-044: Menu-groups minors

- **Source:** review follow-up from PR #60 (REQ-073). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19 (branch `claude/cld-044-menu-groups`).
- **Objective:** Fix the small problems left in adding and removing menu groups.
- **Implementation:** the Remove tick is kept when a save is refused (`settings-navigation.ejs`); the remove choice shows on every group whose only pages are ones the person can move (`removable` in `navFormRows`), so moving pages out and removing is one save; "Move its pages first" is checked from what was sent, with the form's other mistakes (`validateNavPrefs`); the error summary names the group ("Guests & venue: Move its pages to another group first."); new groups of one's own take the number after `lastCustom` (a new field in `nav_prefs`, no migration), so a removed group's id is not reused until c99 and an old tab can't rename a newer group; the add card's name field and buttons belong to the menu form (`form`/`formaction`), so Add and Bring back save the menu's unsaved changes too (`processAddNavGroup` validates both and saves both, or neither), and `public/js/app.js` lets such a submit through without also sending the waiting auto-save. Spanish says "Mueve" throughout; French "groupes personnels". Docs: [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md) "Navigation".
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,189 of 1,189 passed. New and updated cases in `tests/integration/nav-settings.test.js` (tick kept, summary wording, both mistakes at once, add saves menu changes and a refused menu adds nothing, no id reuse against a stale post) and `tests/unit/nav.test.js` (`lastCustom` counter, wrap after c99, older stored choices, removable rules). Headless Chromium with Playwright: renaming a page and pressing Add group at once saved both the rename and the new group; afterwards the menu form still auto-saved with the new-group name empty.
- **Not verified:** screen readers, phones, and native-speaker review of the es and fr wording.

#### CLD-045: Settings-sections minors

- **Source:** review follow-up from PR #59 (REQ-074). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19 (branch `claude/cld-045-settings-sections`).
- **Objective:** Finish the small accessibility and behaviour problems of the foldable, rearrangeable Settings page.
- **Implementation:** `public/js/app.js`: moves are announced as "Moved Your profile to Account, place 2 of 3." or "Moved the Wedding section to place 1 of 4." (`settingsLayout.movedLive`, new `movedSectionLive`, all four languages); a failed save also shows a notice (`data-layout-failed`); a newer save aborts the one in flight (`AbortController`); sections a pointer drag opened fold again when the drag is cancelled with Escape; a `#hash` opens every folded `<details>` around its target (the weddings card's own fold included), and the comment now names a real id. `src/views/settings.ejs`: each section is a `<section>` labelled by its heading; each card partial has `id="card-<id>"`. `src/controllers/settings.js`: `backToCard` sends each card's form back to `/settings#card-<id>` and opens that section on the next render (session, read once), so it also works without JavaScript; when a link to copy is shown at the top of the page the redirect stays `/settings`. Spanish calls the handle "tirador". Docs: [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md) "Settings page".
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,186 of 1,186 passed. New cases in `tests/integration/settings-layout.test.js` (labelled regions, card ids, move and failure texts, coming back at a saved card with its section open once); redirect assertions updated in `appearance`, `email-notifications`, `planner`, `reminder-choices`, `settings-autosave`, `themes` and `wedding-delete` tests. Headless Chromium with Playwright: a keyboard card move announced "Moved Your profile to Account, place 2 of 3."; dragging over the folded Preferences section opened it and Escape folded it again; `/settings#card-password` opened its section.
- **Not verified:** screen readers (VoiceOver, NVDA, TalkBack) reading the regions and announcements, the aborted-save case in a real browser, and native-speaker review of the new es, fr and pt text. After a save the page scrolls to the card, so the flash message at the top may be out of view.

#### REQ-074: Settings grouped into foldable sections, arranged by drag and drop

- **Source:** `notes.txt` and REQ-075. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-04 (PR #59).
- **Evidence:** route `/settings/layout`; `SETTINGS_SECTIONS`; migration `041_settings_layout.sql`; `tests/integration/settings-layout.test.js`; `tests/unit/settings-layout.test.js`.
- **Open follow-ups:** CLD-045.

#### REQ-075: The owner's four-part request (menu and settings)

- **Source:** last line of `notes.txt`. **Owner:** Engineer (request), Claude (delivery). **Final status:** Completed in full.
- **Original text:** "sidebar nav should default minimized, people should be able to delete or leave weddings, categorize settings on the same page for the user to hide or expand as much as they need without scrolling so much, and should be able to add or remove groups without pages under it."
- **Mapping:** minimized menu is REQ-071; delete or leave is REQ-072; categorized, foldable settings is REQ-074; add and remove groups is REQ-073.

#### CLD-015: Day-of mode keeps ticks made offline and sends them when the connection is back

- **Source:** `actions.md` (origin PR #37); the advisor's event-day work order in `notes.md`. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-05 (branch `claude/project-thread-abfcaz`, pending merge).
- **Objective:** On day-of mode, ticking an item off (or undoing it) works without a connection and is saved once the connection is back.
- **Implementation:** `public/js/tick-queue.js` (pure helpers: per-wedding queue in `localStorage` holding only item ids, true/false and a time; latest choice per item wins; entries older than two days are dropped); "Offline day-of ticks" in `public/js/app.js` (offline or on a saved copy a tick is queued and shown as "Waiting to send"; on any signed-in page of the same wedding with a connection it loads `/schedule/day?updated=1` for a fresh form token, checks `X-FP-Wedding`, then posts each tick to the existing `/schedule/:id/done` route; reloads day-of mode and says how many were sent); sign-out clears unsent ticks; `public/sw.js` precaches the new script (`VERSION` v8). No server or schema change for the queue: the route already sets a state, so a repeated tick changes nothing.
- **Behaviour decisions:** last write wins when someone else changed the same item meanwhile; an item deleted meanwhile, or a person who can no longer tick, drops the tick and says so; an expired session keeps the ticks and asks to sign in again. Without JavaScript or `localStorage`, ticking still needs a connection, as before.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 (all tests pass); `tests/unit/tick-queue.test.js`; "what the offline tick queue relies on" in `tests/integration/day-of.test.js`. Manual run in headless Chromium at 390 px with Playwright's offline mode: two ticks and an undo offline on a live page, a reload offline (saved copy kept the ticks), a third tick on the saved copy, then back online: all three reached the database, the activity log recorded them, the queue emptied and "3 ticks made offline were sent." showed; no console errors.
- **Not verified:** a real phone with no signal (ENG-006). Follow-ups: CLD-052 (online tick that fails), CLD-053 (tap time).

#### REQ-005 (part): Emergency information on the event day

- **Source:** QA-006 ("emergency information"), REQ-005. **Owner:** Claude. **Final status:** Completed for this part; REQ-005 stays open for the rest. **Completed:** 2026-12-05 (branch `claude/project-thread-abfcaz`, pending merge).
- **Implementation:** migration `044_emergency_info.sql` (one row per wedding); `src/models/emergency.js`, `src/validators/emergency.js` (all optional; phone numbers must be dialable), `src/controllers/emergency.js`; routes `GET`/`POST /schedule/emergency` (editor); `src/views/partials/emergency-card.ejs` on `/schedule/day` and `/schedule` (folded, open in print), so it is saved for offline with them. Booked vendors with a phone are listed automatically; a vendor member sees the venue and hospital but not other vendors' numbers. Saving is logged in the activity log (`emergency` section). All four languages.
- **Verification evidence:** `tests/integration/emergency.test.js` (save, replace, validation keeps input, escaping, viewer, vendor, another wedding, signed out); `validateEmergencyInfo` in `tests/unit/validators.test.js`; the Chromium run above filled the form and saw the card offline.
- **Not verified:** real phones, screen readers, and Spanish, French and Portuguese wording by a native speaker.

#### REQ-005 (part): Setup and teardown checklists on the event day

- **Source:** QA-006 ("setup and teardown checklists"), REQ-005; started at the owner's request in the project thread on 2026-12-07. **Owner:** Claude. **Final status:** Completed for this part; REQ-005 stays open for the last-minute-changes feed and offline indicators. **Completed:** 2026-12-07 (branch `claude/project-thread-1racm9`, pending merge).
- **Objective:** The team can keep setup and teardown checklists for the day and tick them off in day-of mode, offline too.
- **Implementation:** migration `045_schedule_phase.sql` adds `schedule_items.phase` (`setup`, `event` or `teardown`, default `event`, so existing items are unchanged). `SCHEDULE_PHASES` in `src/constants.js`; the schedule form has a "Part of the day" choice (`validateScheduleItem` refuses anything else; a form without it means the event). `findScheduleItems` orders by part, then time, so "next up" goes from setup to the event to teardown; `groupByPhase` (`src/utils/schedule-phases.js`) puts each part under its own heading on `/schedule`, its print view and `/schedule/day`, but only when some item is not the event, so a schedule without setup or teardown looks as before. Day-of mode keeps one `[data-dayof-list]` wrapper around the three lists, so the offline tick queue (`public/js/app.js`) works unchanged. The guest website (`findPublicSchedule`) shows the event only. Schedule templates and whole-wedding templates keep the part of the day (older templates without it become the event). All four languages.
- **Design choice (assumption, not asked):** setup and teardown are timed schedule items rather than a separate untimed list, so they reuse the tick route, offline queue, saved copy, vendor detail rules and templates with no new route. Within a part, items keep clock order, so a teardown item after midnight lists before one at 11 PM (the same as event items today).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: 796 tests, all pass (lint, format, migration check included). New tests: "setup and teardown checklists (REQ-005)" in `tests/integration/day-of.test.js` (order and headings, next up across parts, redirect after the last setup and last event item, edit keeps the part, tampered part refused with 400 and nothing saved, viewer and vendor cannot add, another wedding gets 404), the website test (setup and teardown never public), the schedule template round trip, `validateScheduleItem` part of the day and `normaliseScheduleItems` in unit tests, `groupByPhase`. Manual run in headless Chromium at 390 px: added a setup, event and teardown item through the form, opened day-of mode, went offline, ticked the setup item ("Waiting to send", next up moved to the ceremony), came back online: the tick was sent, "The tick waiting on this phone was sent." showed, no console errors.
- **Not verified:** a real phone (ENG-006); Spanish, French and Portuguese wording by a native speaker.

#### REQ-005 (part): Last-minute changes on day-of mode

- **Source:** QA-006 ("last-minute changes"), REQ-005; started at the owner's request in the project thread on 2026-12-07. **Owner:** Claude. **Final status:** Completed for this part; REQ-005 stays open for clearer offline indicators (setup and teardown checklists are in PR #71). **Completed:** 2026-12-07 (branch `claude/req-005-changes-feed`, pending merge).
- **Objective:** On the day, the team sees at a glance what changed in the schedule or emergency information since they last looked.
- **Implementation:** no schema change: day-of mode reads the activity log (`findRecentActivity` in `src/models/activity.js`, scoped to the wedding) for `DAY_OF_CHANGE_KEYS` (schedule added, saved, removed; emergency information saved) from the last 24 hours, at most 10, newest first, with the time (and the date when not today) in `APP_TIME_ZONE` and who made it. Ticks are left out (the list shows them). A removal now names the item (`schedule.removedNamed`, `deleteScheduleItem` returns the title); old `schedule.removed` entries still read "Removed from the schedule." Members see the list; vendors do not, as they cannot read the activity log. The list is part of the page, so a saved copy shows it as of when it was saved. All four languages.
- **Design choices (assumptions, not asked):** a 24-hour window and 10 entries; members only (no new access for vendors).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: 791 tests, all pass (lint, format, migration check included). After merging main with PR #71 (setup and teardown): 802 tests, all pass. The time test in `tests/integration/schedule.test.js` now reads times from the list, not the changes. Headless Chromium at 390 px showed an add, an add and a removal, newest first, with no console errors. New tests in `tests/integration/day-of.test.js` ("last-minute changes"): nothing changed shows no section; add, edit and remove show newest first, named, with who and when, and ticks don't; over 24 hours drops off; an old unnamed removal reads well; viewers see it and vendors don't; another wedding's changes never show; a removal from another wedding or with a bad id is 404 and logs nothing.
- **Not verified:** a real phone (ENG-006); native-speaker review of the es, fr and pt wording.

#### REQ-005 (part): Clear offline status on day-of mode

- **Source:** QA-006 ("clear offline availability indicators"), REQ-005; started at the owner's request in the project thread on 2026-12-07. **Owner:** Claude. **Final status:** Completed for this part; REQ-005 stays open until the setup and teardown (PR #71) and last-minute-changes pull requests merge. **Completed:** 2026-12-07 (branch `claude/req-005-offline-status`, pending merge).
- **Objective:** Before losing signal, the team can see whether day-of mode will work without it, and offline they see how old the page is.
- **Implementation:** one status line on `/schedule/day` (`[data-offline-status]` in `src/views/day-of.ejs`, texts in all four languages) in place of the general offline banner there (`hideOfflineBanner`). `public/js/app.js` fills it in: "Ready without signal: saved on this phone at …" from the worker's new `pageStatus` message (`public/sw.js`, reads the saved copy's `Date` header; only event-day paths), "Saving…", "Not saved on this phone…" when saving fails, "No connection. You're seeing this page as it was at …" offline or on a saved copy, and "This browser can't keep pages…" without a service worker. **Reliability fix found while building it:** after a tick, day-of mode lands on `?updated=1`, which the worker never stores, so the saved copy did not have the latest ticks; when the saved copy is more than 2 seconds older than the page on screen, `app.js` now asks the worker to save the page again. No server route, schema or `VERSION` change (what is cached and how is unchanged).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: 789 tests, all pass (lint, format, migration check included). After merging main with PR #71 (setup and teardown): 800 tests, all pass. New tests: `pageStatus` in `tests/unit/sw.test.js` (saved with its time, not saved, never-saved paths not looked up, other origins); "offline status" in `tests/integration/day-of.test.js` (status texts on the page, no duplicate banner there while other pages keep it, viewers and vendors, French). Headless Chromium at 390 px with Playwright: first and second visit "Ready without signal: saved on this phone at 10:58 PM."; after a tick still ready, and the copy reloaded offline showed the tick as done (before the fix it did not); going offline and reloading offline showed "No connection. You're seeing this page as it was at 10:58 PM."; no console errors.
- **Not verified:** a real phone (ENG-006), the "unsupported" text in a browser without service workers, native-speaker review of es, fr and pt.

#### REQ-005: Event-day mode additions (closed)

- **Source:** QA-006 (tester), REQ-005. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (closed by the offline status pull request, #73, branch `claude/req-005-offline-status`, pending merge).
- **Outcome:** every addition asked for is built, each with its own record above: emergency information (2026-12-05), setup and teardown checklists (PR #71), last-minute changes (PR #72) and a clear offline status with the saved copy kept current after each tick (#73).
- **Verification evidence:** see each part's record; after merging #71 and #72 into #73, `npm run check` passes: 806 tests.
- **Not verified:** a real phone with no signal (ENG-006), and native-speaker review of the new es, fr and pt text. QA-006 stays Needs Verification until then.

#### CLD-052: A day-of tick made online is kept when its request fails

- **Source:** `actions.md` (follow-up of CLD-015); started at the owner's request in the project thread on 2026-12-07. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-07 (branch `claude/project-thread-vlfnjz`, pending merge).
- **Objective:** A tick made while the phone says it is online, but whose request fails (weak signal, venue Wi-Fi without internet), is no longer lost on the offline page.
- **Implementation:** `public/js/app.js` ("Offline day-of ticks"): every tick goes into the device queue first; online on a fresh page it is posted at once with the page's own form token and `X-FP-Background` (so the success message is kept for the page loaded next, and the activity log entry is written as before); on success the tick leaves the queue and day-of mode reloads on the item the server would have chosen (`pageAfterTick` in `public/js/tick-queue.js`, since `fetch` drops the redirect's `#fragment`; a fragment-only change reloads instead of just scrolling); no answer within 15 seconds or a network error keeps it "waiting to send" for the existing retries; a refusal with the page's token is retried once with a fresh token. The sent and refused messages now say "waiting on this phone" instead of "made offline" (all four languages). No server, schema or service-worker change.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: 785 tests, all pass; new case in `tests/unit/tick-queue.test.js`. Manual run in headless Chromium at 390 px with Playwright: an online tick shows "Ceremony done." and lands on the next item; a tick whose request is cut (`internetdisconnected`) stays on day-of mode as "Waiting to send" with "1 tick is waiting on this phone…", and is sent when the connection event fires; an undo and a second tick from a page that already had a `#fragment` both reload with their messages; a request that never answers leaves the tick waiting after 15 seconds; the activity log shows each change once.
- **Not verified:** a real phone on weak signal (ENG-006). Without JavaScript or `localStorage`, ticking still needs a connection, as before.

#### REQ-079: Three attractive colour templates plus your own colours

- **Source:** Timothy's feedback in the project chat, 2026-12-08 ("choose more attractive color template options and limit the count to 3 templated options + your own colors"). **Owner:** Claude. **Final status:** Completed; the owner approved the three palettes on 2026-12-08. **Completed:** 2026-12-08 (branch `claude/project-thread-9i6p7n`).
- **Objective:** Settings > Appearance and the planner brand palette offer three curated palettes (Rose "Blush and gold", Sage "Eucalyptus", Navy "Midnight", with new colours) plus your own colours; Champagne and Slate are retired without losing anyone's choice.
- **Evidence:** `npm run check` with `TEST_DB_URL` on a disposable database: lint, format, migrations check and 857 tests passed. `tests/unit/themes.test.js` (AA contrast in light and dark for every palette, exactly three palettes, retired names fold), `tests/integration/themes.test.js` (three choices plus custom offered, a retired name refused, a stored retired name shown as its successor, migration 049 rewrites personal and brand palettes and keeps custom colours, idempotent).
- **Implementation:** `src/themes.js` (`ACCENTS`, `foldPalette`), `PALETTES`/`RETIRED_PALETTES` in `src/constants.js`, migration `049_three_palettes.sql`, regenerated `public/css/themes.css`, `main.css` defaults matched to Rose, labels in all four languages.
- **Outcome:** Stored ids (`rose`, `sage`, `navy`) are unchanged; Champagne users move to Rose, Slate users to Navy. The owner runs `npm run migrate` after deploying (until then `resolveTheme` folds the old names on the fly).

#### REQ-084: Non-critical settings save themselves

- **Source:** the owner's feedback in the project chat (2026-12-08), item "all non critical changes in settings should auto save instead"; the coordinator added: critical settings (money, permissions, privacy, sharing) keep an explicit save with confirmation, progressive enhancement, a clear saved state, tested failure handling. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-unr4s3`, pending merge).
- **Objective:** Profile (name, language), reminder emails, email notifications, appearance and the Menu page save as they change, with a visible saving/saved/failed state; everything that touches money, access, privacy, sharing or what others see keeps its Save button. The list and the rule for new settings: [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md) "Auto-saving settings".
- **Implementation:** `public/js/autosave.js` (timing and ordering, no DOM: debounce 800 ms typing / 300 ms choices, one request at a time, nothing sent while invalid or held) wired in `public/js/app.js` to `form[data-autosave]` (replaces the appearance-only save; the appearance preview stays); `partials/autosave-status.ejs` (status line and Save button). Controllers `processProfile`, `processReminders`, `processNotifications` (`src/controllers/settings.js`) and `processNavigation` (`src/controllers/navigation.js`) answer JSON when asked (`{ saved: true }`, profile `reload` after a language change, 400 with translated messages); without JavaScript they redirect as before. Removing a menu group is held for Save (`data-autosave-hold`); changing a member's role now asks for confirmation. Saved shows a tick, failures show in the danger colour with words; after a failure, an invalid field or a held choice the Save button returns and posts the form normally (so an expired session reaches sign-in). Leaving the page sends a waiting change (`keepalive`) and warns about one that failed. New strings in all four languages; `settings.liveFailed` replaced by `autosave.*`. No schema, route or permission change.
- **Verification:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL 16: 869 of 869 passed. New `tests/unit/autosave.test.js` (6: debounce, no overlapping saves, failure keeps changes unsaved, a throwing send, invalid and held, flush) and `tests/integration/settings-autosave.test.js` (11: which forms auto-save and which keep Save, role confirmation, JSON answers and refusals for each form with nothing saved on refusal, no-JS redirect, signed-out and missing-CSRF requests refused). In headless Chromium at 390 px: the name saved with "✓ Saved."; an empty name showed "Not saved yet" and the Save button; a reminders change with the request cut showed the connection message and the button, which then posted normally and kept the choice; a language change reloaded the page in French; a duplicate menu shortcut showed "Not saved: Shortcut for Vendors: …". With JavaScript off the Save buttons show and post as before.
- **Not verified:** Safari and Firefox, real phones, screen readers reading the status line, and native-speaker review of the new es, fr and pt text. `keepalive` on page exit is browser-dependent; the leave warning covers failed saves only.
- **Outcome:** The rest of the owner's list is handled in other threads.

#### REQ-080: Settings cards resize, and moving snaps to the grid less rigidly

- **Source:** the owner's improvement list in the project chat, 2026-12-08: "improve the settings rearranging to allow resizing options and less rigid but still existing snapping to grid". **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-bdqcmp`, pending merge).
- **Objective:** Each person can make Settings cards wider or narrower, and dragging feels smooth while still landing on the grid. Keyboard and touch keep working, phones stay usable, and the arrangement stays per person.
- **Implementation:** cards sit on a 12-column grid; `settings_layout.widths` holds each person's chosen widths (3 to 12 columns), cleaned by `normaliseSettingsLayout` and filled with defaults by `settingsCardWidths` (wide cards 12, others 4); `validateSettingsLayout` reads `card_width_<id>` from the arrange form ("Its usual width" clears a choice; a missing field keeps it; cards not on the form keep theirs). Each card has a resize grip (`partials/resize-handle.ejs`, a `role="slider"`), and the arrange form has a width choice per card for use without JavaScript. In `public/js/app.js` a dragged card or section now floats under the pointer with a dashed placeholder where it will land, other cards slide aside, and it glides into place on release; resizing follows the pointer and settles on the nearest column. Container queries keep narrow cards at half width below 52rem and make every card full width (grip hidden) below 30rem. No migration (the column is JSON). All four languages. Rules in [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md) "Settings page".
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 (all tests pass); new cases in `tests/unit/settings-layout.test.js` (cleaning, defaults, saving, clearing, keeping and refusing widths) and `tests/integration/settings-layout.test.js` (rendered widths and grip, saved per person through moves, refused width saves nothing, another person unaffected). Headless Chromium with Playwright: mouse resize (4 to 7 columns, saved after reload), keyboard resize (arrows and Home), Escape cancels a resize, mouse drag between cards with the placeholder shown, touch drag on an iPhone 13 and touch drag and resize on an iPad Pro 11 (saved after reload), phone width with no horizontal scroll and full-width cards, no console errors.
- **Not verified:** a real phone or tablet in the hand (ENG-006); how the sliding feels is the owner's call.

#### REQ-081: Menu group icons, chosen or uploaded, and a remembered side menu

- **Source:** the owner's feedback in the project thread on 2026-12-08: "add an icon next to each group that shows and is selectable from the hidden bar - in settings can configure new icons from a library or upload their own" and "save whether the side bar is hidden or shown the sections inside should default to closed every time on load as it does now". **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-ylvxsl`, PR #92, pending merge). REQ-078 to REQ-080 and migration 049 were already used by open PRs #86 to #91, so this request is REQ-081 and its migration is 050.
- **Objective:** Each menu group shows an icon beside its name; the minimized side menu shows the icons and each opens its group; Settings > Menu picks a library icon per group or a picture the person uploads (validated by content and size, theirs alone); the side menu stays shown or minimized as left, while its groups start closed on every page.
- **Implementation:** library and defaults in `src/utils/nav-icons.js`; choices in `nav_prefs.icons` (`normaliseNavPrefs`, `validateNavPrefs` accepts only library names and the person's own uploads, `withoutIcon`); uploads in `nav_icons` and `users.sidebar_open` (migration `050_nav_icons.sql`), `src/models/nav-icons.js`, `validateNavIconUpload` (PNG, JPEG, GIF, WebP by first bytes, 100 KB, 20 per account); routes `POST /settings/navigation/icons`, `GET /settings/navigation/icons/:id`, `POST /settings/navigation/icons/:id/delete`, `POST /settings/sidebar` (`src/controllers/navigation.js`); `partials/nav-icon.ejs`, `partials/header.ejs`, `settings-navigation.ejs`; rail and picker styles in `public/css/main.css`; `public/js/app.js` saves the toggle in the background and treats rail groups as dropdowns. Supersedes the "nothing is saved" part of REQ-071 (the `#site-nav` `:target` fallback is replaced by the toggle form). Docs: frontend-and-accessibility.md "Navigation", authorization-and-tenancy.md "Menu icons", feature-impact-matrix.md, README routes.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 (873 tests, all pass; one existing assertion in `tests/integration/appearance.test.js` was updated for the new summary markup). New `tests/integration/nav-icons.test.js` (library choice, SVG/oversized/missing/forged uploads refused, owner-only serving and deleting, another account's icon id refused on the form, delete resets groups, 20-icon limit, cascade on account delete), rewritten `tests/integration/side-header.test.js`, new unit cases in `tests/unit/nav.test.js`, `nav_icons` in the role-matrix cross-planner sweep. Manual run in headless Chromium: rail icons and the small group menu at 1280 px (keyboard Enter opens, Escape and an outside click close), shown menu kept after reload with groups closed, toggle without JavaScript, icon picker and upload on Settings > Menu, phone menu at iPhone 13 size; no console errors.
- **Not verified:** real devices, screen readers, the es, fr and pt wording by a native speaker, and a very short window with many groups in the rail. Uploaded icons are not stored for offline use, so an offline copy of a page shows those groups without their picture.

#### CLD-043: Delete-a-wedding minors

- **Source:** review follow-up from PR #58 (REQ-072, archived). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-19 (branch `claude/cld-043-delete-wedding-minors`).
- **Objective:** Tidy the delete-a-wedding follow-ups: the misplaced leave-handler comment, a test that deletes a fully populated wedding, consistent Spanish quotes and tense, and a double submit that reported "You deleted" twice.
- **Implementation:** `src/controllers/settings.js`: the leave comment now sits on `processLeaveWedding`; when `deleteWedding` finds the wedding already gone (`missing`, a second submit that waited on the first one's row lock) the owner sees `settings.weddingAlreadyDeleted` ("“{name}” was already deleted.") instead of a second success message. The new key is in all four languages. Spanish delete-wedding strings use «» and the preterite ("se conservó") throughout. No schema, route or permission change.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a disposable local PostgreSQL: 1,187 of 1,187 passed. New cases in `tests/integration/wedding-delete.test.js`: a wedding with vendors, payments, guests on tables and in a hotel block, linked tasks, budget, schedule, appointments, gifts, decisions, colours, emergency info and activity is deleted, and every table with a foreign key to weddings is checked for leftovers; a second submit held behind the first one's lock says "already deleted" and not "You deleted" (this test fails without the fix).
- **Not verified:** native-speaker review of the new es, fr and pt text.

#### CLD-030: Change the account email in Settings

- **Source:** REQ-066 (the privacy policy says people can correct their information in Settings). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-030-change-email`, pending merge).
- **Objective:** let a person change the email they sign in with.
- **Implementation:** `POST /settings/email` (`processEmail` in `src/controllers/settings.js`; `account`, `requireRealAccount`, `passwordLimiter`), `validateEmailChange` (`src/validators/auth.js`), `updateEmail` (`src/models/users.js`), `notifyEmailChanged` (`src/services/notifications.js`), a form in the Profile card (`src/views/settings/profile.ejs`). It needs the current password (accounts without one are asked to set one first), lowercases the address, treats the UNIQUE violation as "already used" (409), and emails the old address about the change when email is set up. New keys in all four languages. Docs: authorization-and-tenancy.md ("Changing the account email"), integrations-and-notifications.md.
- **Verification evidence:** `tests/integration/change-email.test.js` (6 tests: the form; wrong password 401, bad, same and taken addresses refused with the value kept; CSRF and signed-out refused; success lowercased, sign-in with the new address only, notice to the old address logged; works without email set up; a Google-only account is asked to set a password). `tests/integration/vendor-role.test.js` lists the route as an account route. `npm run check` with a disposable test database.
- **Not verified:** the form in a browser on a phone; the Stripe customer's email is not updated (billing uses the stored customer ID, so payment still works).
- **Outcome:** people change their own email instead of asking by email.

#### CLD-029: Delete your own account from Settings, or by a script

- **Source:** REQ-066; the advisor rated account deletion High ([notes.md](notes.md) "SaaS readiness"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-029-delete-account`, pending merge).
- **Objective:** let people delete their own account and the weddings only they belong to, as the privacy policy describes, instead of by hand.
- **Implementation:** `deleteAccount` (`src/models/accounts.js`), `validateDeleteAccount` (`src/validators/auth.js`), `processDeleteAccount` (`src/controllers/settings.js`), `POST /settings/account/delete`, a new Settings card `deleteAccount` (account section; hidden for trials), `scripts/delete-account.js` (`npm run delete-account -- <email> --yes`). Rules: email typed plus current password when there is one; refused while the plan still charges, while the only owner of a wedding others belong to, or while administering a company with other planners; weddings only they belong to are deleted except ones holding invoices (kept, memberless, as billing records); the session is regenerated. New keys in all four languages. Docs: authorization-and-tenancy.md ("Deleting your own account").
- **Verification evidence:** `tests/integration/delete-account.test.js` (8 tests: the card; wrong email, wrong password, no CSRF, signed out refused with nothing deleted; deletion of the account, own wedding, guests and templates, then signed out and unable to sign in; sole owner refused, then allowed once another member owns the wedding; a wedding with invoices kept memberless; active plan refused, plan set to end allowed; company administrator refused; a Google-only account confirms with the email alone). `settings-layout.test.js` and `vendor-role.test.js` updated for the new card and route. The script was run against the disposable test database (usage message, unknown email, a deletion). `npm run check` with a disposable test database.
- **Not verified:** the card in a browser; the script against production (owner-run only).
- **Outcome:** account deletion is self-service and follows the privacy policy; the policy's "ask us by email" route still works through the script.

#### CLD-060: Download your data: the wedding's for its owner, your own account's for you

- **Source:** owner decision 2026-12-07 (data export before launch; [notes.md](notes.md) "SaaS readiness"). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-060-data-export`, pending merge).
- **Objective:** let a person download their data, and a wedding's owner the wedding's data, in an open format, scoped like every other read.
- **Implementation:** `GET /settings/export/wedding.zip` (`owner` chain) and `GET /settings/export/account.zip` (`account` chain), both behind a new `exportLimiter` (10 an hour per account). `src/models/export.js` lists every table with explicit columns: the wedding's (wedding, members, guests, tables, gifts, hotels, vendors, vendor payments and proposals, budget, checklist, schedule, appointments, decisions, questionnaires, invoices with their lines, instalments and payments, music, inspiration, emergency information, files) and the account's (profile, weddings and role, leads, time, hourly rates, services, packages, templates, message templates, questionnaires, calendar events). No secrets: no password hash, RSVP, calendar, invite or inquiry tokens, Stripe ids. Uploaded files go in under `files/`, read one at a time. `src/utils/csv.js` (UTF-8 with BOM, CRLF, quoting, formula cells prefixed with `'`) and `src/utils/zip.js` (stored entries, no new dependency; `safeEntryName`). Links in the Settings wedding-details card (owner only) and profile card, and "want a copy first?" links in both delete cards. New keys in all four languages. Docs: authorization-and-tenancy.md ("Data export", role matrix, tests).
- **Verification evidence:** `tests/integration/data-export.test.js` (7 tests: the owner's zip, headers and CSV content; files byte for byte with safe names; no other wedding's rows and no secrets; editor, viewer, client and vendor refused, and an editor's own wedding gives only that wedding; signed-out redirected; account download is the person's own, without secrets; the links show only where allowed). `tests/unit/csv.test.js` and `tests/unit/zip.test.js` (including the system `unzip -t`). `role-matrix.test.js` and `vendor-role.test.js` updated for the new routes. In a browser (Playwright, desktop and 390 px): the links in the cards, and a real download that `unzip -t` accepts. `npm run check` with a disposable test database.
- **Not verified:** opening the CSV files in Excel, Numbers and Google Sheets by hand; a large wedding (250 MB of files) against production's database.
- **Outcome:** people can take their data with them before launch. Owner decisions (2026-12-20, relayed via project chat): a planner whose plan lapsed still downloads the weddings they own (`requireOwnerEvenLapsed`, tested in `tests/integration/billing.test.js`); the privacy policy is left without a mention of the Settings download.

### Engineering process and tooling

#### ENG-010: Dependabot alerts and security updates

- **Source:** CLD-075 and the automation proposals (section 7). **Owner:** Engineer. **Final status:** Completed (owner-confirmed). **Completed:** confirmed 2026-12-20; the owner ticked it in `actions.md` and said "ENG-010 and ENG-011 are done" (relayed via the project chat).
- **Verification evidence:** the owner's confirmation. Claude cannot read the repository's security settings from this environment, so it did not check them.

#### ENG-011: Migrations run on every deploy

- **Source:** the owner, 2026-12-08 (automation proposals, section 6). **Owner:** Engineer. **Final status:** Completed (owner-confirmed). **Completed:** confirmed 2026-12-20, as for ENG-010.
- **Verification evidence:** the owner's confirmation. Claude did not check the Render settings. CLD-078 later replaces the deploy command with `npm run predeploy`.

#### CLD-054: Engineering contract, architecture documentation, skills and guardrails

- **Source:** the owner's request in the project chat ("CLAUDE.md Engineering Architecture Modernization", 2026-12-05). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-05 (branch `claude/project-thread-4adfvu`, pending merge).
- **Objective:** turn `CLAUDE.md` into a concise engineering contract backed by architecture documents, reusable Claude Code skills and automated checks, without changing application behaviour.
- **Implementation:** `CLAUDE.md` moved from `notes/` back to the repository root (Claude Code only loads a root `CLAUDE.md` at the start of a session) and rewritten: layers, data ownership and authorization table, engineering standards, impact assessment, testing rules; every detailed rule of the old file moved to one document in `docs/architecture/` (index, authorization and tenancy, database and migrations, billing and entitlements, financial calculations, offline and caching, integrations and notifications, frontend and accessibility, feature impact matrix, quality gates). Skills in `.claude/skills/`: `feature-development`, `security-audit`, `qa-regression`, `tester-triage`. Hooks in `.claude/settings.json` (`.claude/hooks/`): refuse edits to shipped migrations, `themes.css` and `package-lock.json`; Prettier check and short reminders after edits. Guardrails: ESLint layer rules (SQL only in models), `tests/helpers/test-db.js` (refuses a non-disposable `TEST_DB_URL`), `scripts/check-migrations.js` (`npm run check:migrations`, in `npm run check` and CI), unit tests `architecture-lint`, `route-access`, `views-csp`, `migrations`, `repo-hygiene`, `test-db-guard`, `claude-hooks`. CI checks out full history for the migration check; the labeler workflow moved to `actions/labeler@v5` with a `.github/labeler.yml`. No application code under `src/` or `public/` changed.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a local PostgreSQL 16 throwaway database; results are in the pull request. Each new check was also shown to fail on a deliberate violation (SQL in a controller, an edited shipped migration, an inline style, a forbidden file name, a hook edit to a shipped migration).
- **Not verified:** the labeler run (it uses the workflow on `main`, so only a pull request opened after the merge shows it: ENG-009); the hooks inside a live Claude Code session on the owner's Windows computer.
- **Open follow-ups:** CLD-055, ENG-009.
- **Note 2026-12-07:** ENG-009 is done; see its record below.

#### ENG-009: The Labeler workflow failed at startup on every pull request

- **Source:** CLD-054 follow-up; the owner confirmed the startup failure on 2026-12-07. **Owner:** Engineer (check), Claude (fix). **Final status:** Completed. **Completed:** 2026-12-07 (PR #68).
- **Cause:** since 2026-12-02 GitHub blocks `pull_request_target` in public repositories by default (changelog "pull_request_target blocked by default December 2"). The repository is public, and all 10 Labeler runs ended in `startup_failure` with no jobs. The YAML, labeler v5 config and permissions were not at fault.
- **Fix:** `.github/workflows/label.yml` runs on `pull_request` and skips pull requests from forks (read-only token). No repository setting was changed; the alternative was an Actions policy allowing `pull_request_target` for that file (Settings → Actions → Policies).
- **Verification evidence:** the Labeler run on PR #68 succeeded and added the `documentation` and `ci` labels (GitHub Actions run 47881172362).

#### ENG-006: Test on real phones

- **Source:** `actions.md` (QA-005, the advisor's P0 for the event-day schedule). **Owner:** Engineer. **Final status:** Completed. **Completed:** 2026-12-09 (ticked by the owner in `actions.md`; the owner confirmed "Yes, it's done" in the project chat on 2026-12-09; archived by Claude in the notes audit).
- **Scope asked for:** the seating chart, venue editor, guest list, long forms, the date and time pickers (CLD-067) and, with special attention, the mobile event-day schedule, also with no signal.
- **Verification evidence:** the owner's confirmation only; no notes on devices or results were left in `actions.md`. **Code references:** `/schedule/day`, `public/sw.js`.
- **Outcome:** no new defect reported from it. The date-field fix of 2026-12-09 (CLD-080, QA-021) got its own iPhone check (see the CLD-080 record).

#### ENG-002: PDFs open in the owner's browsers

- **Source:** `actions.md` (former `ACTIONS.md` task 4 and `notes.txt` PR #20 follow-ups). **Owner:** Engineer. **Final status:** Completed. **Completed:** 2026-12-07 (ticked by the owner in `actions.md`; archived by Claude).
- **Verification evidence:** the owner's note: "Checked all these browsers and more, worked like a charm." (Chrome, Firefox, Safari and a phone were asked for.) **Code references:** `src/controllers/files.js`.
- **Outcome:** no browser showed a blank or blocked PDF; no follow-up.

#### ENG-005: "Add to calendar" works on phones

- **Source:** `actions.md` (PR #36 follow-ups). **Owner:** Engineer. **Final status:** Completed. **Completed:** 2026-12-07 (ticked by the owner in `actions.md`; archived by Claude).
- **Verification evidence:** the owner's note: "Worked for both IOS and Android." A desktop browser was also asked for and is not mentioned. **Code references:** `/appointments/:id/calendar.ics`, `src/utils/ics.js`.
- **Outcome:** no defect; the code follow-ups stay in CLD-012.

#### CLD-049: Stale "notes.txt" comment in the landing page controller

- **Source:** `actions.md` (left out of the documentation audit as a source change); picked up at the owner's request in the project thread on 2026-12-08. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/small-fixes-cld-049-039-001-041`, one pull request for the four, pending merge).
- **Objective:** `COMING_NEXT` in `src/controllers/home.js` was described twice, once as "Ideas from notes.txt", a file that is now `notes/notes.md`.
- **Implementation:** one JSDoc comment that says what the list is for and where plans live. Comment only; no behaviour change.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 : lint, format, migration check and 812 tests (the four changes together), all pass.

#### CLD-039: Drop the unused column `users.sidebar_collapsed`

- **Source:** `actions.md` (follow-up to REQ-071); picked up at the owner's request in the project thread on 2026-12-08. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/small-fixes-cld-049-039-001-041`, one pull request for the four, pending merge).
- **Objective:** Remove the column added by `039_sidebar.sql`, unused since the side header stopped saving whether it was minimized, without editing the shipped migration.
- **Implementation:** migration `047_drop_sidebar_collapsed.sql` (`DROP COLUMN IF EXISTS`). Numbered 047 because 046 is taken by the CLD-002 pull request; migrations apply by name and skip applied files, so either may merge first. Nothing in `src` or `tests` referred to the column (checked with `grep`), and no query uses `SELECT *` on `users`.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 812 tests (the four changes together), all pass. New test "the old saved choice is gone from the database (CLD-039)" in `tests/integration/side-header.test.js`.
- **Outcome:** The stored true/false values are deleted when the migration runs on the server; they were not shown or used anywhere.

#### CLD-001: Each wedding's next appointment on the planner's all-weddings page

- **Source:** `actions.md` (origin PR #24); picked up at the owner's request in the project thread on 2026-12-08. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/small-fixes-cld-049-039-001-041`, one pull request for the four, pending merge).
- **Objective:** On `/planner`, each wedding card shows its next appointment, so a planner sees the coming meetings across clients without opening each wedding.
- **Implementation:** `findPlannerOverview` in `src/models/planner.js` adds `next_appointment` (title, date, time) per wedding: one `DISTINCT ON` query over the weddings already listed for the planner (their memberships, vendors excluded), from `todayIso()` on, in the appointments page's order (timed before untimed on the same day). `src/views/planner.ejs` shows it as a "Next appointment" fact, only when there is one. New key `planner.nextAppointment` in all four languages.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 812 tests (the four changes together), all pass. New test "each wedding card shows that wedding's next appointment (CLD-001)" in `tests/integration/planner.test.js` (the soonest from today, timed before untimed, past and later ones left out, none shown for a wedding without one, another wedding's appointment never shown).
- **Not verified:** a browser check of the card at phone width; the fact uses the card's existing `dl` layout. Native-speaker review of the es, fr and pt wording. Like the appointments page, an appointment counts as coming up until the end of its day (CLD-003).

#### CLD-041: Link previews (Open Graph)

- **Source:** `actions.md`; picked up at the owner's request in the project thread on 2026-12-08. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/small-fixes-cld-049-039-001-041`, one pull request for the four, pending merge).
- **Owner decision (2026-12-08):** previews on public marketing pages only; wedding links get a neutral "You're invited" card with no names or photos ("I agree no names or photos").
- **Implementation:** Open Graph and `twitter:card` tags in `src/views/partials/head.ejs`. Marketing pages (those with a search description: `/`, `/register`, `/start`, `/login`, `/try`, `/privacy`, `/terms`) show the page title and description with a new 1200 × 630 image `public/images/og-card.png` (the logo and name). The wedding website (`/w/:slug`), RSVP (`/rsvp/:token`) and invitation (`/invite/:token`) pages set `invitationPreview` and show "You're invited" / "Open the link to see the details." in the visitor's language with `public/images/og-invite.png` (the rings only), so apps never pick a photo off the page; they give no `og:url`, so the token is not repeated. `res.locals.siteUrl` and `pageUrl` in `src/app.js` come from `APP_URL`, as the sitemap does. Four new `preview.*` keys in all four languages. Both images were made from `public/images/logo.svg` in headless Chromium.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 812 tests (the four changes together), all pass. New `tests/integration/link-previews.test.js`: the product card on each marketing page with absolute addresses; on the website, RSVP and invitation links, the preview tags never contain the couple's or guest's names, the venue, the year or the token, have exactly one image (the neutral one) and no `og:url`; Spanish wording for a Spanish visitor; no preview tags on signed-in pages.
- **Not verified:** how WhatsApp, iMessage, Slack and Facebook draw the card (they need the deployed address; Facebook's Sharing Debugger can check it). The page `<title>` on the wedding website and RSVP page still names the couple for the browser tab; apps use `og:title` when it is there. The inquiry form is left without preview tags.

#### CLD-061: The guest list was hidden inside the RSVP links panel

- **Source:** `actions.md`, from the UX/UI audit of 2026-12-08 (QA-007); fixed at the owner's request in the project thread the same day. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-gn2zd7`, pull request pending merge).
- **Objective:** The guest list shows whether or not the RSVP links panel is open, and the "Answers close on" and "Import guests from a spreadsheet" forms work in a browser.
- **Implementation:** `src/views/guests.ejs` closes the close-date `<form>` and the RSVP links `<details>`, which were left open, so the browser had put the import form and the whole guest list inside them.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 823 tests, all pass. New `tests/unit/views-markup.test.js` checks every template closes its forms and folding sections and never nests a form (it failed on the old `guests.ejs`); new test in `tests/integration/guest-import.test.js` checks the rendered page once every guest has a link (failed before the fix). In Chromium at 390 px: the guest list shows with the panel folded, saving the close date says "Closing date saved." and the import preview opens (before: no list, and 403 "Form expired" for both).
- **Outcome:** QA-007 resolved.

#### CLD-067: Date and time fields in the app's own style

- **Source:** owner request in the project thread, 2026-12-08 ("replace all the default input with the wedding style"; on a phone a tap anywhere in a date or time field should open the picker, on a desktop a click may select the text but must start at the beginning). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-7erdlm`, pull request pending merge).
- **Fields covered:** all 31 found with `grep -rnE 'type="(date|time|datetime-local)"' src/views` (no `datetime-local`), listed in the pull request: 25 date fields (wedding date on the dashboard, welcome page, planner page, Settings and Your weddings; appointment and calendar event dates; task and decision due dates; payment due and paid; lead wedding date and follow-up; hotel book-by; time entry; contract signed; vendor hold and proposal valid-until; invoice issued (new and edit), installment due and payment received; gift received; RSVP close date; inquiry form) and 6 time fields (appointment, calendar event and schedule item start and end).
- **Implementation:** new `public/js/date-picker.js` (loaded from `partials/head.ejs`, precached by `public/sw.js`, `VERSION` v9) enhances every native field in place; the strings are ten `picker.*` keys in all four languages on `<body data-picker-text>`; styles in `public/css/main.css` ("Date and time fields"). The native field keeps its name, value format, `min`, `max`, `required` and server validation; without JavaScript the browser's picker shows, now in the chosen light or dark scheme. How it behaves: [frontend-and-accessibility.md](../docs/architecture/frontend-and-accessibility.md#date-and-time-fields). Reading of "always bring the user to the beginning": a click that enters the field starts at its first part; once inside, a click picks the part to correct (so a typo in the year can still be fixed with the mouse).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 836 tests, all pass. New `tests/unit/date-picker.test.js` (dates, leap days, month grids and week starts, min and max, 12/24-hour, 12 AM and PM, minute steps, names in four languages, device-local today), a template check in `tests/unit/views-markup.test.js` (every date and time field is native, named, labelled and not read-only), and `tests/integration/date-picker.test.js` (the script and the strings in each language; the fields stay native and keep typed values after a 400). In Chromium: desktop 1100 px in light (English) and dark (French), clicking the year part then typing `12252026` gives 2026-12-25; button, arrow keys, Enter, Escape, Alt+Down, outside click and Tab trap work; axe finds nothing in either dialog; iPhone 13 emulation in light (English), dark (Spanish) and French: a tap opens the sheet, the field becomes editable again after a pick, the field stays visible above the sheet; with JavaScript off the native fields show and no button is added; no console or CSP errors.
- **Not verified:** real iPhone and Android phones (emulated touch only; the read-only-during-tap approach is what keeps their own pickers closed), Firefox and Safari on desktop (only Chromium here; Firefox may still open its own picker on a click), and 200% zoom. Added to ENG-006.

#### CLD-068: Recovery runbook and restore check

- **Source:** roadmap feature audit, Priority 1 order approved by the owner on 2026-12-08 ([future/2026-12-08-roadmap-feature-audit.md](future/2026-12-08-roadmap-feature-audit.md), prompt 8.1). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** A written way to recover the database, and a safe way to check that a restored copy is complete.
- **Implementation:** "Backups and recovery" in [database-and-migrations.md](../docs/architecture/database-and-migrations.md#backups-and-recovery) (Render's recovery options as documented on 2026-12-08, six recovery steps, forward-only rollback). `npm run verify-restore` (`scripts/verify-restore.js`, `src/db/restore-check.js`) prints every table's row count and the last migration from `VERIFY_DB_URL` inside a `READ ONLY` transaction; it refuses a database whose name has no `restore` or `test` unless `--production` is passed, and keeps the URL out of error messages. `buildSslOptions` is now exported from `src/models/db.js` so the script uses the app's TLS settings. ENG-008 now lists the owner's steps.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 (see the pull request for the count), all pass. New `tests/unit/restore-check.test.js` (name guard, `--production`, password never in the message, report format) and `tests/integration/verify-restore.test.js` (counts and last migration on a migrated database, a write is refused and no transaction is left open, the script's output and refusal).
- **Not verified:** the restore itself on Render (owner, ENG-008), and the production database plan.

#### CLD-069, CLD-007 and CLD-010: Links stay inside one wedding, and templates are copies

- **Source:** roadmap feature audit, Priority 1 item 2 approved by the owner on 2026-12-08 (prompt 8.2); CLD-007 from PR #26's review, CLD-010 from PR #32's review, the cascade test from CLD-043 (PR #58). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** The database itself refuses a vendor member, vendor invite or appointment linked to another wedding's vendor (CLD-007) and a guest placed in another wedding's hotel block (CLD-010); a test guards that every table pointing at `weddings` cascades or sets null; and a test proves that changing a master template never changes a wedding that already used it (the roadmap's "particularly important test").
- **Implementation:** migration `048_same_wedding_links.sql`: `UNIQUE (id, wedding_id)` on `vendors` and `hotel_blocks`, and composite foreign keys `(vendor_id, wedding_id)` on `wedding_members`, `wedding_invites` and `appointments` and `(hotel_block_id, wedding_id)` on `guests`, alongside the existing single-column keys, which keep their CASCADE or SET NULL. Before adding them it clears existing cross-wedding appointment vendors and guest hotel blocks (optional links, never shown) and stops with a message if a vendor member or invite points at another wedding's vendor, rather than delete anyone's access. Pattern recorded in [database-and-migrations.md](../docs/architecture/database-and-migrations.md) rule 4.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 852 tests, all pass. New `tests/integration/schema-integrity.test.js` (7 tests): cross-wedding inserts and updates refused with a foreign-key error, same-wedding ones accepted; deleting a vendor still clears an appointment link and removes its vendor member, deleting a hotel block still clears a guest; the vendor, hotel and placing-a-guest pages still work; every foreign key to `weddings` is CASCADE or SET NULL; a whole-wedding template applied to a wedding, then replaced with changed content, renamed and deleted, leaves that wedding's tasks, schedule, budget and vendors unchanged. Without migration 048 the four link tests fail. On an upgraded database: cross-wedding appointment and guest links planted with the new keys dropped were cleared by re-running 048, a planted cross-wedding vendor member stopped it with its message, and running it twice is safe.
- **Not verified:** the production data (whether any cross-wedding links exist there; the app has refused them since PRs #26 and #32, so none are expected). CLD-043's other items stay open.

#### CLD-070 and CLD-048: Budget money overview, with every figure defined

- **Source:** roadmap feature audit, Priority 1 item 3 approved by the owner on 2026-12-08 (prompt 8.3); CLD-048 from QA-002. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** One place on the budget page that shows what is overdue, what is due soon and how much of the budget is planned, and labels that cannot confuse "left in the budget" with "still owed".
- **Implementation:** `findBudgetOverview` in `src/models/payments.js` (NUMERIC sums in SQL, `todayIso()`, the same payments as `findPaymentsDue`); `src/controllers/budget.js`, `src/views/budget.ejs`: a second row of boxes (Overdue with the number of payments, Due in the next 30 days, Planned in categories with the unplanned or over-planned amount), a one-line definition under every summary figure, "Remaining" renamed "Left in budget" (es/fr "Disponible", pt "Disponível"; fr was "Reste", next to "Reste dû"), a "Print this summary" button (JavaScript only, `data-print`) and the forms hidden when printing. Fifteen new `budget.*` keys in all four languages. Rules in [financial-calculations.md](../docs/architecture/financial-calculations.md).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 858 tests, all pass. New `tests/integration/budget-overview.test.js` (6 tests): empty wedding; overdue before today, due from today through today + 30 (day 31 left out), paid, undated, Declined and Researching vendors' payments left out, another wedding's payments left out, cents exact (100.10 + 200.20 = 300.30), totals equal to the "Payments due" list; singular wording; planned against the budget, then over-planned; a viewer sees the figures without forms; Spanish, French and Portuguese labels with no missing key. In Chromium: desktop 1100 px, iPhone 13 and print media screenshots, no console errors.
- **Not verified:** 200% zoom, dark theme, and a real printer (print media emulated only).
- **Outcome:** QA-002 resolved.

#### CLD-071: Business view, first release

- **Source:** roadmap feature audit, Priority 1 item 4 approved by the owner on 2026-12-08 (prompt 8.4); plan gating by owner decision D1 (Professional and Agency). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** A read-only page where the person who runs a planning business sees how it is doing as a whole: money, sales, workload and the weddings at risk.
- **Implementation:** `GET /business` on the planner chain with `requireFeature('business')` (`PLAN_FEATURES.business = ['professional', 'agency']`), menu entry "Business" in the planner group. `src/controllers/business.js`; queries `findPlannerInvoices` (`models/invoices.js`), `findLeadPipeline` (`models/leads.js`), `findWeddingsPerMonth` and `findWeddingRiskCounts` (`models/planner.js`), reusing `countLeadsDue`, `findPlannerPaymentsDue`, `findTimeTotals` and `findCommittedByWedding`; pure arithmetic in `src/utils/business.js` on top of `summarizeInvoice`. `src/views/business.ejs` (tables and `<progress>` bars, no chart library, no JavaScript), 35 `business.*` keys and `nav.business` in all four languages. Not in the service worker. No schema change. Rules in [financial-calculations.md](../docs/architecture/financial-calculations.md) and [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md); plan gate in [billing-and-entitlements.md](../docs/architecture/billing-and-entitlements.md).
- **Choices made:** lead conversion counts the leads that came in during the 12 months shown (the day a lead came in never changes; the day it was last edited does). Overdue client installments on the at-risk list come only from the planner's own invoices. Profitability per wedding (revenue per hour), operating expenses, CSV download and the agency rollup are not in this release (audit section 5.3).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 877 tests, 876 passing; the one failure (`vendor-role.test.js`, which lists every account page checked for vendors) was fixed by adding `/business` and re-run alone, 17 of 17 passing. New `tests/unit/business.test.js` (11 tests: month arithmetic across years, invoiced by issue month with voids left out, collected net of refunds agreeing with `summarizeInvoice`, overpaid and overdue, conversion, every risk reason and the 30-day edge) and `tests/integration/business.test.js` (8 tests: empty state; only invoices of weddings the planner runs, archived included, a shared wedding where they are an editor and a non-planner wedding left out; another planner's leads, invoices and hours never shown; workload and risk include a shared wedding but not archived or vendor ones; open links; couples 404 and signed-out to login; Spanish, French, Portuguese). `billing.test.js`: trial 200, Solo to `/billing`, lapsed can still read. `role-matrix.test.js`: `/business` shows nothing of another planner. In Chromium: desktop 1100 px and iPhone 13 screenshots, no console errors, no page overflow, the at-risk button opened the right wedding by keyboard.
- **Not verified:** 200% zoom, dark theme, and month boundaries with a non-UTC `APP_TIME_ZONE` in the browser (unit-tested through stored calendar dates).

#### CLD-072: Checklist task dependencies

- **Source:** roadmap feature audit, Priority 1 item 5 approved by the owner on 2026-12-08 (prompt 8.5). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-08 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** "B waits for A": a task shows what it is waiting on and cannot be ticked until those tasks are done, with the rule kept in the database and through templates.
- **Implementation:** migration `051_task_dependencies.sql`: `checklist_task_dependencies (task_id, depends_on_id, wedding_id)`, primary key on the pair, a check against a task waiting for itself, and composite foreign keys `(task, wedding)` with `ON DELETE CASCADE` against a new `UNIQUE (id, wedding_id)` on `checklist_tasks`, so both tasks are in the same wedding. `models/checklist.js`: `setTaskDependencies` (locks the wedding's tasks, refuses a loop with a recursive query before writing), `addDependenciesByText` (templates; skips missing tasks and loops), `toggleTask` refuses to tick while a prerequisite is open and says which; every task row carries `waiting_on` and `depends_on`. Edit page: a "Waits for" multiple choice of the wedding's other tasks, saved with the task in one transaction (`controllers/checklist.js`, `validateTaskDependencies`). Checklist: "Waiting on: …" under a blocked task. Templates store `waitsFor` by task text (`checklistItemsFrom`, `normaliseChecklistItems`, `dependencyPairsOf`), for checklist and whole-wedding templates. Five new strings in all four languages. Reminders and the planner's overdue counts are unchanged. Documented in [database-and-migrations.md](../docs/architecture/database-and-migrations.md), [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md) and the feature impact matrix.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 963 tests, all pass. New `tests/integration/task-dependencies.test.js` (9 tests): the edit page lists other tasks only and saves the choice; ticking refused while the prerequisite is open, allowed after, unticking always allowed; a client follows the same order, a viewer can neither tick nor edit; loops of two and three refused with nothing changed; a task of another wedding refused by the form and the database, and a self-link by the database; clearing the choice and deleting a prerequisite remove the link; a checklist template saved and applied to another wedding keeps the link, once; a stored template with a loop applies without it; Spanish, French and Portuguese. `tests/unit/templates.test.js`: links kept by text, broken and self links dropped. Migration run twice on a database that already had it: safe. In Chromium: choosing two tasks on the edit page, the refusal message and the "Waiting on" note, the field without JavaScript, iPhone 13 width without overflow, no console errors.
- **Not verified:** 200% zoom and dark theme. **Not included:** due dates relative to the task waited on (roadmap audit 4.3 mentions it; not in prompt 8.5).

#### CLD-073: Approval-triggered tasks

- **Source:** roadmap feature audit, Priority 1 item 6 approved by the owner on 2026-12-08 (decision D3, prompt 8.6). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** in a planner's client wedding, a decision can name one of the planner's checklist templates; the first time the couple approves it, the template's tasks are added to the wedding, dated from the wedding day, and the planner is told how many.
- **Implementation:** migration `052_decision_task_templates.sql`: `decisions.on_approve_template_id` (`ON DELETE SET NULL`, so a deleted template never blocks an approval) and `on_approve_applied_at` (set once, so reopening and approving again adds nothing). Ask and edit forms: an optional "When approved, add tasks from" select, shown to askers in planner weddings only, listing their own checklist templates (plus the one already chosen); `validateDecision` refuses any other id. `controllers/decisions.js` `processAnswer`: the answer, the tasks (`applyChecklistTemplate`, shared with the template apply page, links included) and the mark are one transaction; at approval the template is looked up through `findAskerTemplate`, among the wedding's owners' and editors' templates only. The asker sees "When approved, adds the tasks of …" / "Tasks of … added on approval" on the decision. `notifyDecisionAnswered` adds "N tasks from “…” were added to the checklist." Nine new strings in all four languages. Documented in the README, [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md) and [integrations-and-notifications.md](../docs/architecture/integrations-and-notifications.md).
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 980 tests (after merging main), all pass. New `tests/integration/approval-tasks.test.js` (8 tests): only the planner's own templates are offered and another planner's id is refused; sending back adds nothing, the first approval adds both tasks with dates 120 and 30 days before the wedding and their "waits for" link, a stale second approval and reopen-and-approve add nothing; a database failure while adding tasks returns 500 and leaves the decision open, and approving again then works; a deleted template and a template outside the asking side approve with nothing added; a wedding with no date gets undated tasks; edit keeps and clears the choice; the couple and a viewer neither see nor set it; a couple's own wedding has no field and a tampered id is refused. `tests/integration/email-notifications.test.js`: the email line in English and Spanish.
- **Browser check (Chromium):** planner picks the template on the ask form; the client (iPhone 13) approves; both tasks appear dated 2031-02-14 and 2031-05-15; the planner's card says the tasks were added; the client never sees the template; the field works without JavaScript; no overflow at phone width and no console errors. **Not verified:** 200% zoom and dark theme.
- **Not included:** tasks already on the checklist (same text) are skipped, not duplicated, and are not counted in the email.

#### CLD-074: Client progress timeline

- **Source:** roadmap feature audit 4.4, owner decision D5 of 2026-12-08 ("yes, add it"); the owner said "Start" in the project thread on 2026-12-08. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09 (branch `claude/project-thread-b0gbhb`, pull request pending merge).
- **Objective:** a milestone strip on the couple's wedding home: vendors booked, decisions done, payments, final details.
- **Implementation:** pure rules in `src/utils/milestones.js` (`weddingMilestones`): each milestone is not started, in progress or done, with a one-line detail and a link. Vendors: done when every vendor not declined is booked (`findVendorStats` now also counts declined). Decisions: done when every decision is approved (`findDecisionCounts`). Payments: done when something is committed and nothing is owed, from `findMoneySummary` (no new money arithmetic). Final details, defined by Claude because the spec named no rule: every guest has answered and the event-day schedule has items (`countScheduleItems`). `controllers/dashboard.js` shows it only in planner weddings and only until the wedding day has passed (the wrap-up card takes over); the couple and the planner see the same strip. The state is written in words, not shown by colour alone. 21 new strings in all four languages. Documented in the README and the feature impact matrix.
- **Verification evidence:** `tests/unit/milestones.test.js` (5 tests: each rule, the declined-vendor case, singular guest, money formatted by the caller); `tests/integration/milestones.test.js` (5 tests): a new client wedding shows four milestones not started, the same to the couple and the planner; each milestone follows the wedding's own data and a finished wedding of the same planner is not counted; Spanish; no strip after the wedding day; no strip in a couple's own wedding.
- **Full check and browser check:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 1,011 tests, all pass. In Chromium: the strip at desktop width, iPhone 13 width, dark theme and 200% zoom with no overflow, without JavaScript, no console errors.
- **Also in this change:** main's check failed after PR #98 and PR #99 both shipped a migration numbered 052. Shipped files are never renamed, the two touch different tables and apply in file-name order, so `tests/unit/migrations.test.js` now lists 052 as a number two shipped migrations share (`SHIPPED_SHARED_NUMBERS`), and still refuses any new repeat.

#### CLD-082: Each wedding has its own time zone

- **Source:** `actions.md` (found during CLD-047); the owner decided on a decision card on 2026-12-09 that each wedding gets its own time zone instead of one app-wide zone. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09 (branch `claude/project-thread-81eezp`, pull request pending merge).
- **Objective:** a destination wedding's appointments export at the right moment and its day rules ("today", overdue, RSVP closing) follow where it happens, without moving any existing wedding.
- **Implementation:** migration `058_wedding_time_zone.sql`: `weddings.time_zone` (NULL = `APP_TIME_ZONE`, so every existing wedding keeps its zone; length check). `src/utils/today.js`: `appTimeZone`, `weddingTimeZone`, `weddingToday`, `canonicalTimeZone` (named zones from Node's list only, no bare offsets), `timeZoneNames`. Settings > Wedding details: a "Time zone" select for the owner (first option "Same as the app (…)"), shown read-only to other members; `validateWedding`/`updateWedding`. Wedding pages use `weddingToday(req.wedding)` for every day rule (payments, budget, vendors, invoices and the invoice email, checklist, schedule, appointments, hotels, decisions, proposals, gifts, dashboard and vendor-home countdowns, wrap-up, automations, message templates); `daysUntil` takes a `YYYY-MM-DD` today. Public RSVP links close and show the answered day in the wedding's zone. Appointment `.ics` files and the personal feed use each wedding's zone (`buildCalendarFeed` takes a zone per event); own calendar events stay in the app zone. Activity log and day-of changes give times in the wedding's zone, now worked out in Node. `<body data-time-zone>` is the wedding's zone on its pages. Views across weddings keep the app zone (follow-ups in CLD-098). Four new strings in all four languages. New [dates-and-time-zones.md](../docs/architecture/dates-and-time-zones.md); financial-calculations, integrations, offline docs, the feature impact matrix and the README updated.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16: lint, format, migration check and 1,115 tests, all pass. New `tests/integration/wedding-time-zone.test.js` (10 tests): a wedding without a zone keeps the app zone; the owner saves a zone (stored as `Europe/Lisbon` from `europe/lisbon`); `Mars/Base` and `+05:00` refused with the value kept and `aria-invalid`; a viewer sees it and cannot change it; Lisbon spring and autumn daylight saving changes; an Auckland party from 23:30 to 00:30 and a 9 AM New Year's Day breakfast that is still the old year in UTC; the feed with a Lisbon wedding, an Auckland wedding and an own event in the app zone; the activity log on the far side of midnight in Kiritimati; RSVP answers closed in Kiritimati on the app's closing day (this test fails on the old code). Unit tests: `weddingTimeZone` fallbacks, today either side of midnight and on a DST night, zone validation, `daysUntil` with a day string, a feed event in its own zone on New York's repeated hour. In Chromium at iPhone 13 width, with and without JavaScript: the zone saves, `data-time-zone` follows it, no overflow, no console errors.
- **Not verified:** 200% zoom, dark theme and a real phone. **Owner action:** run `npm run migrate` on Render after merging (decision C, 2026-12-08).

#### CLD-062: The file upload field stays inside its card on phones

- **Source:** `actions.md`, from the UX/UI audit of 2026-12-08 (QA-008); fixed with CLD-080 after the owner asked, on 2026-12-09, for more problems like the overflowing date fields to be found while fixing them. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09 (branch `claude/project-thread-omhpom`, pull request pending merge).
- **Objective:** no file field makes a page scroll sideways at phone width.
- **Implementation:** `public/css/main.css`: `input[type='file']` gets `width: 100%`, `max-width: 100%` and `min-width: 0` for every file field, not only `.upload-form`, because the menu icon upload on Settings > Menu overflowed the same way (24 px at 390 px), which the audit had not listed.
- **Verification evidence:** new `tests/unit/field-widths.test.js` (fails on the old stylesheet); `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16, after merging main (see below). Chromium at 390 px with touch, all four languages: before, `/files` was 42 px and `/settings/navigation` 24 px wider than the screen; after, no signed-in page (couple and planner, 46 pages) has anything past the screen's edge apart from QA-022.
- **Not verified:** Safari and real phones.

#### REQ-090: Automations: a planner's own "when this happens, add these tasks" rules

- **Source:** the owner's improvement list in the project chat, 2026-12-08 ("create an automation section to make your own workflows"); spec [future/2026-12-09-planner-automations.md](future/2026-12-09-planner-automations.md); the owner chose decision W-A (a) on 2026-12-09: build the first version now, for Professional and Agency. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09 (PR #101, branch `claude/project-thread-8idxr2`, pull request pending merge).
- **Objective:** a planner sets a rule once (trigger "a vendor is booked", optionally one category, or "a decision is approved", optionally a word in its title; action "add the tasks of one of my checklist templates") and it applies in every client wedding they own or edit, once per vendor or decision, without ever blocking the booking or approval.
- **Implementation:** migration `053_automations.sql` (`automations`; `automation_runs` with a partial unique index on (rule, wedding, subject) for `done` runs). `models/automations.js` (all SQL scoped by `user_id`; `createAutomation` checks the 20-rule limit and the template owner in one statement; `findRulesToRun` only for the wedding's owners and editors who are planners, with their billing columns; `runRule` claims the run, applies the template through `applyChecklistTemplate` inside a savepoint, records `failed` and logs ids only on error). `validators/automations.js`; `controllers/automations.js` (page, add, edit, on/off, delete; `runAutomations` skips couples' own weddings, weddings whose day has passed and owners whose plan lacks the feature). Hooked into `addBookedVendorTasks` (vendor add, edit, status, accepted proposal; own transaction after the vendor is saved) and `processAnswer` (inside the answer's transaction). `PLAN_FEATURES.automations` (Professional, Agency), a pricing-table row, `requireFeature` with an optional message key (`billing.needsAutomations`), menu entry under Planner, 59 strings in all four languages. Documented in the README, [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md), [integrations-and-notifications.md](../docs/architecture/integrations-and-notifications.md), [billing-and-entitlements.md](../docs/architecture/billing-and-entitlements.md) and the feature impact matrix.
- **Verification evidence:** `npm run check` with `TEST_DB_URL` on a throwaway local PostgreSQL 16 after merging main (with PR #100): lint, format, migration check and 1,024 tests, all pass. New `tests/integration/automations.test.js` (13 tests): add, list, edit, turn off and on, delete; missing or another planner's template, unknown trigger or category, empty and 121-character names refused with nothing saved and fields named in words; another planner gets 404 on view, edit, toggle and delete with nothing changed, and their rules never run in a wedding they are not in; the couple, a couple account and signed-out visitors are refused; category filter, once per vendor (unbook, delete the tasks, book again adds nothing); a rule that is off or whose template was deleted does not run; decision title filter ignoring capitals, sent back adds nothing, reopen and approve again adds nothing; a database failure inside a rule keeps the vendor booked, records a failed run, shows the error flash and the history, and a later booking runs; nothing after the wedding day; the 20-rule limit; Solo is sent to upgrade with the automations message and its rules do not run, a lapsed plan reads but cannot change; a couple's own wedding never runs a planner's rule; Spanish, French and Portuguese with no raw keys. `role-matrix.test.js` sweeps the new `:id` routes; `vendor-role.test.js` lists the six routes as checked account pages. In Chromium (dev server, throwaway database): adding a rule, booking a photographer adds the template's two tasks next to the three standard ones ("5 tasks were added"), the run history, the edit page at iPhone width without overflow, adding a rule with JavaScript off, no console errors.
- **Not verified:** 200% zoom and dark theme; wording by native speakers. **Not included:** W2 to W4 of the spec (editable booked-vendor tasks, time-based triggers, emails); the template delete confirmation does not name rules that use it.
- **Follow-ups:** CLD-081 (business view upgrade message).

#### CLD-080: Date and time fields stay inside their card on iPhone

- **Source:** QA-021 (the owner's iPhone screenshots, project chat, 2026-12-09). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09 (branch `claude/project-thread-omhpom`, PR #103, with CLD-062); verified on a real iPhone by the owner the same day.
- **Objective:** on iPhone, Gifts "Arrived on", Decisions "Answer by" and Settings > Wedding details "Wedding date" fit their card, the date sits on the left, and an empty field keeps its height.
- **Implementation:** `public/css/main.css`: `input[type='date']` and `input[type='time']` drop Safari's own appearance, so they size like any other input (Safari ignored `width: 100%` and added the padding on top); the value is aligned to the start. `tests/unit/field-widths.test.js`.
- **Verification evidence:** the owner, project chat, 2026-12-09, asked "Did the date fields fit on your iPhone after the fix?": "yes". The full check for PR #103 is in the CLD-062 record.
- **Follow-up:** the owner reported in the same message that after closing the app's date and time picker on iPhone the phone's own picker appears; that is a separate defect, handled in its own thread, not part of this record.

#### CLD-077: Records check for the task tracker (report only)

- **Source:** [automation proposals](future/2026-12-08-automation-proposals.md) section 4; owner decision A (2026-12-08): report only. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20 (branch `claude/cld-077-records-check`, pending merge).
- **Objective:** warn about ticked tasks still in actions.md, a tick that contradicts its Status, an ID in both actions.md and the archive, a reused ID, and a task naming an ID nothing defines, without editing or archiving anything.
- **Implementation:** `scripts/check-notes.js` (`npm run check:notes`, part of `npm run check` and a CI step). It reads task lines in the legend's format from `notes/actions.md`, and the IDs that `##`–`####` headings define in `notes/archive.notes.md` and `notes/tester_findings.md` (the part before the heading's colon). A heading that archives part of a task does not close the IDs it names. It prints warnings and always exits 0. Recorded in `docs/architecture/quality-gates.md`.
- **Verification evidence:** `tests/unit/notes-check.test.js` (7 tests: parsing, agreeing records, contradicting and left-open ticks, reuse, open and archived, archived twice, partial archives, undefined IDs). Run on `main`'s notes it reports three owner ticks: ENG-004 (ticked, Status Deferred), ENG-010 and ENG-011 (ticked, Status Not Started). Those are left for the owner to confirm; nothing was archived. `npm run check` results are in the pull request.
- **Not verified:** the CI step on GitHub (it runs on this pull request).
- **Outcome:** contradictions in the tracker show up on every check instead of when someone notices.

#### CLD-076: Migration number clash check

- **Source:** [automation proposals](future/2026-12-08-automation-proposals.md) section 3 (owner approved the clash check first, 2026-12-08); widened by the audit action plan of 2026-12-09 (AP-06) with the rule that a new number must be above `main`'s highest. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** stop two parallel branches from shipping migrations with the same number (as PR #98 and PR #99 both shipped 052), and stop a lower number merged late from being applied out of order.
- **Implementation:** `scripts/check-migration-numbers.js` (`npm run check:migration-numbers`, part of `npm run check`, a CI step with a read-only `pull-requests: read` token). It lists the migrations the branch adds and fails when a number is already on the base branch, is lower than the base branch's highest, or is added by another open pull request against the same base, naming both pull requests. Without a token or pull request number (locally), or when the GitHub API cannot be read, it prints a notice and checks only the base branch. Recorded in `docs/architecture/quality-gates.md` and `database-and-migrations.md`.
- **Verification evidence:** `tests/unit/migration-numbers.test.js` (parsing, clash on the base branch, lower than the highest, clash with an open pull request naming both, several problems, empty base). Run by hand: two untracked files numbered 053 and 057 failed with the files on `main` named; the open pull request reader, run against the live API, found migration 058 in PR #123; a refused token printed the notice and passed. `npm run check` results are in the pull request.
- **Not verified:** a real clash between two open pull requests in CI (it needs two such pull requests).

#### CLD-075: Dependabot version updates

- **Source:** [automation proposals](future/2026-12-08-automation-proposals.md) section 7 (owner approved it first, 2026-12-08); audit action plan of 2026-12-09, AP-07 (include GitHub Actions so pinned actions stay current). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** dependency and GitHub Actions updates arrive as tested pull requests instead of waiting for someone to remember or for `npm audit` to turn an unrelated pull request red.
- **Implementation:** `.github/dependabot.yml`: npm weekly, minor and patch grouped, majors one at a time, a 3-day cooldown, at most 5 open; GitHub Actions monthly, grouped, at most 2 open. No new package. Recorded in `docs/architecture/quality-gates.md`.
- **Verification evidence:** the file passes the Prettier check; `npm run check` results are in the pull request. GitHub validates the file once it is on `main`.
- **Not verified:** the first Dependabot pull request arriving and passing CI (needs the merge; the audit plan's "done when"). Security updates depend on ENG-010.

#### CLD-101: Harden the CI workflow

- **Source:** audit action plan of 2026-12-09, AP-08 (the owner asked Claude to act on the plan, project chat, 2026-12-09). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** cancel superseded runs per pull request, bound the job's run time, pin actions to commit SHAs, and run `npm audit` weekly and on demand instead of only when someone pushes.
- **Implementation:** `.github/workflows/ci.yml`: a `concurrency` group per pull request with `cancel-in-progress` on pull requests only (other runs get a group of their own, so runs on `main` are never cancelled or dropped); `timeout-minutes: 20`; `actions/checkout` and `actions/setup-node` pinned to the SHAs of the releases `main` already used (`@v7` after Dependabot's PR #129: checkout v7.0.1, setup-node v7.2.0), so nothing else changes; `workflow_dispatch` and a weekly `schedule` (Monday 06:17 UTC). Recorded in `docs/architecture/quality-gates.md`.
- **Verification evidence:** SHAs read from the actions' tags with `git ls-remote`; Prettier check of the workflow; `npm run check` results are in the pull request.
- **Seen working on the pull request:** its second push cancelled the first run's `check` (check run `cancelled` on 5a5b06a, `success` on e92f963).
- **Not verified:** a scheduled run appearing in the Actions tab (needs the merge; the cloud session cannot read Actions run pages). GitHub disables scheduled workflows after 60 days without repository activity.

#### CLD-102: Guard the issue summary workflow

- **Source:** audit action plan of 2026-12-09, AP-09 (the owner asked Claude to act on the plan, project chat, 2026-12-09). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-09.
- **Objective:** in a public repository, an issue from an outside account must not start an AI run (`models: read`) or a comment (`issues: write`).
- **Implementation:** `.github/workflows/summary.yml`: the job runs only when `github.event.issue.author_association` is `OWNER`, `MEMBER` or `COLLABORATOR`; the unneeded checkout and `contents: read` are gone (`gh issue comment` now names the repository with `--repo`); `timeout-minutes: 5`. The workflow was kept rather than deleted, because whether issues are used for intake is the owner's call. Recorded in `docs/architecture/quality-gates.md`.
- **Verification evidence:** Prettier check of the workflow; `npm run check` results are in the pull request.
- **Not verified:** an issue from an outside account producing no run and no comment, and an owner's issue still getting its summary (both need the merge and a real issue).

#### CLD-056: Invoices on Professional and Agency, and who may void or delete them

- **Source:** owner decision 2026-12-07 (was SHR-002, thread "Survey open work"): the planner decides whether their assistants may void or delete invoices, and invoices are a Professional and Agency feature, like leads. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20.
- **Objective:** a Solo planner does not get invoices, and a planner can keep voiding and deleting invoices to themselves.
- **Implementation:** `PLAN_FEATURES.invoices` (Professional and Agency) and the pricing comparison row now follow it; the invoice chains end with `invoicesPlan` (`requireFeature('invoices', 'billing.needsInvoices')`), after the role check, so the couple and a lapsed planner still read existing invoices. Migration `062_invoice_assistant_rights.sql` adds `users.assistants_void_invoices` (on by default, so assistants keep what they could do before; Claude's call). It is a checkbox under Settings > Your business (explicit Save, like the rest of that card), read from the wedding owner with the membership (`findWeddingsForUser`, `findWeddingForMember`), and gives `invoicePermissions(...).canRemove`; void and delete use the new `invoiceRemover` chain (`requireInvoiceRight('remove')`), and an assistant without the right sees a line instead of the controls. The setting is in the account data export. Recorded in `billing-and-entitlements.md` and `authorization-and-tenancy.md`.
- **Verification evidence:** `tests/integration/invoices.test.js` (setting off: an assistant's void and delete are refused and hidden while they still add lines and the planner still deletes; setting on again: the assistant deletes; a Solo planner is sent to `/billing` and creates nothing while the couple still reads; Professional opens them again), `tests/integration/role-matrix.test.js` (void and delete pinned to `requireInvoiceRight:remove`), `tests/unit` pricing comparison. `npm run check` results are in the pull request.
- **Not verified:** the Settings checkbox on a phone and in the other three languages in a browser. Invoice reminder emails for a Solo planner's existing invoices still go out (unchanged; not part of the decision).

#### CLD-026: Inquiry form features (embeddable version, and the planner picks the questions)

- **Source:** REQ-063 follow-ups; owner decision 2026-12-20 (relayed via project chat) to build the embeddable form, with only the inquiry page frameable by other sites. **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20.
- **Objective:** a planner can put their inquiry form on their own website, and choose which questions it asks.
- **Implementation:** the embed (`/inquire/:key/embed`, signed form token, frame posture) merged in PR #195; see `authorization-and-tenancy.md`. Question picker: migration `063_inquiry_fields.sql` adds `users.inquiry_fields` (all five optional questions by default, so existing forms are unchanged); a "Ask couples for" checkbox group on the Leads page's inquiry card posts to `POST /leads/form/fields` (`planner` chain and `leadsPlan`, like the rest of the form's settings); `readInquiryFields` keeps only known questions, `askedInquiryFields` reads the stored list defensively, and `validateInquiry(body, asked)` drops answers to questions the form does not ask before validating. Name and email are always asked. Both the full page and the embedded form follow the choice.
- **Verification evidence:** `tests/integration/inquiry.test.js` (picker defaults, saving a subset with a made-up field ignored, both pages show only the chosen questions, dropped answers including an invalid one, name and email still required, everything unticked still works, a couple cannot reach the route), plus the earlier embed tests and browser check from another origin (PR #195). `npm run check` results are in the pull request.
- **Not verified:** the picker in a real browser, on a phone, or in the other three languages.

#### REQ-086: Music sections editors can add, rename, reorder and delete

- **Source:** the owner's improvement list, 2026-12-08 ("allow configuration of music sections (add, edit, reorder, delete)"); approved as M2 of the [music spec](future/2026-12-08-music-playlists.md). **Owner:** Claude. **Final status:** Completed. **Completed:** 2026-12-20.
- **Objective:** a wedding's editors shape the music page's sections themselves instead of the six fixed ones.
- **Implementation:** migration `066_music_sections.sql` (`music_sections` with `preset` or `name`, `music_tracks.section_id`; the six defaults for every wedding with songs, each song moved by its old English section name, any other name kept as a section of its own). `models/music.js` (`findSections` adds the defaults to a wedding that has none, `addSection` under a wedding row lock with the 20-section limit, `renameSection`, `moveSection`, `deleteMusicSection` refusing the last one); `controllers/music.js` and a Sections card on `/music` for editors (rename in place, ↑/↓, Delete with a confirmation naming the songs that go with it, Add); every song form, the search results, "Copy songs for Spotify" and its plain-text export name sections by id (a default's slug still works). Spec limits kept: 1 to 60 characters, unique per wedding whatever its case, at least one section, at most 20. Saving a default under its current name leaves it translated. The data export lists each song's section. Recorded in `integrations-and-notifications.md`. Follow-up CLD-104 drops the old `music_tracks.section` column once 066 has run in production.
- **Verification evidence:** `tests/integration/dj.test.js` (defaults, add with trimming, a duplicate in another case, empty and too-long names with the typed value kept, a viewer refused, renaming a default keeps its songs and shows the new name, a clash on rename, reorder, adding a song to a new section by id, another wedding's section not found for rename, delete, add-song and export, delete with its songs, the last section kept and the defaults not coming back, the 20 limit; migration 066 run twice over old rows, including two names differing only in case), `services.test.js` and `role-matrix.test.js` updated for section rows. Screenshots of the Sections card on desktop, with a rename error, and at phone width. `npm run check` results are in the pull request.
- **Not verified:** the card in the other three languages, keyboard-only use, and a real Spotify search adding to a new section (search needs Spotify keys; adding by link was tested).

## 2. Resolved tester findings

#### QA-014: Settings > Menu is cut off on phones

- **Source:** UX audit by Claude, 2026-12-08, confirmed by the owner's screenshot, 2026-12-09. **Classification:** Improvement (usability). **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-094).
- **Verification evidence:** see the CLD-094 record above.

#### QA-024: The Templates page names a button that is not a link

- **Source:** the owner's screenshot, project chat, 2026-12-09. **Classification:** Improvement (usability), confirmed. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-095).
- **Actual:** "No checklist templates yet. On a wedding’s checklist, open “Save as template”." with no way to get there from the message.
- **Verification evidence:** see the CLD-095 record above.

#### QA-009: The home link has no accessible name when only the rings show

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Defect. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-063).
- **Verification evidence:** see the CLD-063 record above.

#### QA-010: The wedding switcher shows almost no keyboard focus

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Defect. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-064).
- **Verification evidence:** see the CLD-064 record above.

#### QA-011: Days outside the month are too faint in dark mode

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Defect. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-065).
- **Verification evidence:** see the CLD-065 record above.

#### QA-012: The task progress ring overlaps page titles on phones

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Defect. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-066).
- **Verification evidence:** see the CLD-066 record above.

#### QA-022: The calendar's month bar is a few pixels too wide in Spanish and French

- **Source:** Claude, 2026-12-09. **Classification:** Defect (minor). **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-096).
- **Verification evidence:** see the CLD-096 record above.

#### QA-013: Delete looks the same as Edit on touch screens

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Improvement (risk of deleting by mistake). **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-100).
- **Verification evidence:** see the CLD-100 record above.

#### QA-015: On phones the main list starts far down the page

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Improvement. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-103).
- **Verification evidence:** see the CLD-103 record above.

#### QA-018: Small touch targets

- **Source:** UX audit by Claude, 2026-12-08. **Classification:** Improvement (accessibility). **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-097).
- **Verification evidence:** see the CLD-097 record above.

#### QA-002: Budget terminology should be consistent

- **Source:** the advisor's review in `tester_findings.txt`. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-08 (CLD-048, with CLD-070).
- **Verification evidence:** each summary figure on the budget page has a definition under it in all four languages; "remaining" is now "Left in budget" (French "Disponible" instead of "Reste", which sat next to "Reste dû"); `tests/integration/budget-overview.test.js` checks the labels in every language.

#### QA-020: Keyboard shortcuts don't work as expected

- **Source:** owner feedback in the project chat, 2026-12-08 ("shortcuts don't seem to work as I expected"). **Classification:** Defect. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-08 (CLD-079).
- **Reproduced (Chromium, local build):** "g" then Shift+L, and Shift+G then Shift+L, did nothing; a hidden page's shortcut did nothing; digit shortcuts depended on the keyboard layout.
- **Verification evidence:** see the CLD-079 record above.

#### QA-001a: A schedule item from 10 PM to 1 AM was refused as "end before start"

- **Source:** `tester_findings.txt` item 1 (the "Events crossing midnight" test case). **Owner:** Claude. **Final status:** Resolved (code and test present; test not re-run). **Completed:** 2026-12-04 (PR #44).
- **Verification evidence:** `src/validators/schedule.js` (`overnightMinutes`); `tests/integration/schedule.test.js` checks `/schedule`, `/schedule?print=1` and `/schedule/day` all show "next day". The original note also reports a manual check with Chromium set to Auckland time; that check is not reproduced here.
- **Not resolved:** the tester's original symptom (7:00 to 9:00 shown as 12:00 AM to 9:00 PM) was not reproduced and stays open as QA-001.

#### QA-003: Invitation roles and permissions need an audit

- **Source:** `tester_findings.txt` (the reviewer asked to verify what editors and assistants can access, edit, delete and invite, and that couple accounts never receive planner-level permissions). **Owner:** Claude. **Final status:** Resolved (verified; no defect found). **Completed:** 2026-12-07.
- **Verification evidence:** the CLD-046 record above and `tests/integration/role-matrix.test.js`.

#### QA-007: Guest page markup was broken: the guest list disappeared and two forms failed

- **Source:** UX/UI audit by Claude, 2026-12-08 (commit `f5927e0`), reproduced in Chromium. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-08.
- **What happened:** once every guest had an RSVP link, the RSVP links panel started folded and the guest list, left inside it by an unclosed `<details>`, was hidden; the import form sat inside the unclosed close-date form, so both posted to `/guests/rsvp-settings` with two CSRF fields and got 403 "Form expired". Route tests post directly, so none caught it.
- **Verification evidence:** see the CLD-061 record above.

#### QA-008: The file upload field made the page scroll sideways on phones

- **Source:** UX/UI audit by Claude, 2026-12-08 (commit `f5927e0`), reproduced in Chromium. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-062).
- **Verification evidence:** see the CLD-062 record above.

#### QA-005: Mobile usability on real phones

- **Source:** the advisor's review in `tester_findings.txt`. **Classification:** Improvement (manual test). **Owner:** Engineer. **Final status:** Resolved. **Completed:** 2026-12-09 (ENG-006).
- **Verification evidence:** see the ENG-006 record above.

#### QA-006: Event-day mode could add more

- **Source:** the advisor's review in `tester_findings.txt` (large readable entries, current and upcoming activities, vendor contact shortcuts, setup and teardown checklists, emergency information, last-minute changes, clear offline indicators). **Classification:** Enhancement, P1. **Owner:** Claude (build), Engineer (real-phone check). **Final status:** Resolved. **Completed:** 2026-12-09.
- **Verification evidence:** every requested part is built and archived (REQ-056, CLD-015, CLD-052 and the four REQ-005 records, PRs #65 and #71 to #73); the owner confirmed the real-phone check (ENG-006) on 2026-12-09.
- **Follow-up still open:** CLD-053 (keep the tap time of an offline tick).

#### QA-021: Date fields ran past the card's edge on iPhone

- **Source:** the owner, project chat, 2026-12-09, with three iPhone screenshots (dark mode, English). **Classification:** Defect. **Owner:** Claude. **Final status:** Resolved. **Completed:** 2026-12-09 (CLD-080).
- **Cause:** Safari on iPhone draws date and time fields with its own appearance, which ignores `width: 100%` and adds the padding on top (WebKit bug 301648).
- **Verification evidence:** see the CLD-080 record above; the owner confirmed the fix on a real iPhone.

#### QA-025: Three small layout defects on planner and checklist pages

- **Source:** Claude, while testing setup as a new planner, 2026-12-26 (commit `3a444fa`, Chromium). **Classification:** Defect (visual), confirmed. **Status:** Fixed 2026-12-26 (CLD-106).
- **Folding sections lose their triangle on touch screens.** "Save as template" and "Add from template" on the checklist and schedule look like plain text, because the touch-target rule sets `.disclosure summary` to `display: inline-flex`, which drops the native marker (`public/css/main.css`).
- **"Turn on the form" on Leads sits in the middle of its card** while everything around it is left-aligned, and "Ask couples for" touches it from below (`views/leads.ejs`).
- **The explanation on Automations touches the "Name" label** below it, with no space between (`views/automations.ejs`).
- **Implementation task:** CLD-106.

## 3. Cancelled, superseded and retired

#### CLD-037a: Side header "hide button ignores a failed response and quick repeated clicks"

- **Source:** `notes.txt` review leftovers of the side header (PR #52). **Disposition:** Superseded. **Reason:** the saved hide and show choice and its `POST /settings/sidebar` endpoint were removed by the minimized-menu work (PRs #56 and #57), so there is no request left to fail. Verified: no `sidebar` route in `src/routes/index.js`; `users.sidebar_collapsed` is only in migration `039_sidebar.sql`.

#### SHR-003: Shared client portal

- **Source:** the original `notes.txt` ("partly done"). **Disposition:** Closed, nothing more needed. **Reason:** the owner confirmed on 2026-12-07 that the client portal needs nothing beyond what is built (client role, decisions to approve, file uploads, planner brand palettes).

#### Retired working notes from the original files

- `notes.txt` "Next up: building the new ideas at the bottom in order, one pull request each." Retired: every idea in that list has a pull request, except the follow-ups that are now CLD tasks.
- `ACTIONS.md` "Nothing here stops me building" and "I remove each one once it's done". Retired as file text; the equivalent working agreement is in [CLAUDE.md](../CLAUDE.md) "Documentation" (now "Where things are recorded").
- `ACTIONS.md` owner tasks 1 and 2 (numbering starts at 3) had already been removed before this audit; their content is only in Git history (`git log --follow ACTIONS.md`).

#### Retired: the feature-gap table of the advisor's review (snapshot, 2026-11)

The review rated these as "Not confirmed" and "High": lead and inquiry CRM, proposals and quotes, invoicing and payments, email integrations, reusable templates, mobile and offline, file management (Medium). Status now: CRM, inquiry form, invoices, reusable templates, files and mobile or offline are built (REQ-062, REQ-063, REQ-067, REQ-029, REQ-009, REQ-024); proposals and quotes exist as vendor proposals (REQ-036) and invoices; email integration is open (REQ-002). The review said its coverage was "your reported implementation, not an independent code or workflow audit".

Full original ratings, assessment then priority: multi-wedding management (strong foundation, maintain); client collaboration (strong foundation, improve); vendor management, timelines and tasks, guest management, budget management, contracts and e-signatures, seating and floor plans, wedding websites (core coverage, improve); team permissions (strong foundation, improve); automated reminders (implemented, improve); reporting and analytics (implemented, later); lead and inquiry CRM, proposals and quotes, invoicing and payments, email integrations, reusable templates, mobile and offline (not confirmed, high); calendar integrations (implemented as a one-way feed, improve); file and document management (not confirmed, medium).

## 4. Appendix: original wording of the archived items

Copied from `notes.txt` at commit `7a7ae6f`, with the open follow-ups removed (they are tasks in [actions.md](actions.md)). Line numbers refer to that file. Leading `[x]` and `[~]` marks are the old status marks.

- **REQ-007** (`notes.txt` line 8): - [x] Navigation grouped into dropdowns (Planning, Money, Guests & venue, Event day, Planner), a styled wedding menu, the task badge just under the header, a −/+ pill on each question in the questionnaire builder (− removes it, + adds one under it), a header on one line on wide screens, and stylesheets that always match the page (fixes the badge looking different between pages). (PR #17, merged; pill and one-line header in PR #19)
- **REQ-008** (`notes.txt` line 9): - [x] Reusable questionnaires, proposals, email messages, and follow-up templates. (/library and /questionnaires, PR #15, merged; proposals are text templates for now)
- **REQ-009** (`notes.txt` line 10): - [x] Store inspiration boards, floor plans, contracts, and other files in each event workspace. (/files, stored in PostgreSQL, PR #14, merged)
- **REQ-010** (`notes.txt` line 11): - [x] Gamify task completion with a banner in the top right with tasks and an animation for completion. (Progress badge and celebrations, PR #12, merged)
- **REQ-011** (`notes.txt` line 12): - [x] Customizable checklists with due dates, priorities, and task owners. (Priorities and owners, PR #11)
- **REQ-012** (`notes.txt` line 13): - [x] Guest lists, RSVPs, meal choices, accessibility needs, plus-ones, and seating assignments. (Meals and access needs, PR #11)
- **REQ-013** (`notes.txt` line 14): - [x] Multiple concurrent weddings with calendar views, search, filters, and workload summaries. (/calendar and /search, PR #11)
- **REQ-014** (`notes.txt` line 15): - [x] Post-event wrap-up tasks for final payments, rentals, feedback, and archiving. (Wrap-up card, vendor ratings, archive, PR #11)
- **REQ-015** (`notes.txt` line 16): - [x] Notification flags like "10 example tasks added." or "Successfully Logged In." only show for a few seconds. (PR #9)
- **REQ-016** (`notes.txt` line 17): - [x] Wedding color palette page, with taking a picture, uploading an image, or a hex code color selector, and the option to make the app match it. (/colors, PR #9)
- **REQ-017** (`notes.txt` line 18): - [x] Venue layout design page. (/layout, PR #9)
- **REQ-018** (`notes.txt` line 19): - [x] Redo logo. (PR #9)
- **REQ-019** (`notes.txt` line 20): - [x] Settings > Appearance changes colors live without scrolling or saving, and the background is configurable. (PR #9)
- **REQ-020** (`notes.txt` line 21): - [x] Improve the look of the wedding selector dropdown in the header. (PR #9)
- **REQ-021** (`notes.txt` line 22): - [x] A visual seating-chart editor with table sizes and guest grouping. (Seating chart plus the venue layout page)
- **REQ-022** (`notes.txt` line 23): - [x] Track budgets, quotes, contracts, deposits, payment schedules, and final costs.
- **REQ-023** (`notes.txt` line 24): - [x] Build editable event-day schedules with vendor arrival times, contacts, setup notes, and contingency plans.
- **REQ-024** (`notes.txt` line 25): - [x] Make essential schedules and contacts easy to access on mobile, including offline on event day.
- **REQ-025** (`notes.txt` line 26): - [x] Let users choose a color theme for the app, and let planners set a brand palette their clients see.
- **REQ-026** (`notes.txt` line 27): - [x] Playground: a private trial wedding with examples, without signing up; a banner says nothing is kept unless you sign up, and signing up keeps it. Trials idle for a day are deleted. (PR #23)
- **REQ-027** (`notes.txt` line 28): - [x] French and Brazilian Portuguese, alongside English and Spanish, checked by native speakers. (PR #23)
- **REQ-028** (`notes.txt` line 29): - [x] DJ page: songs added from Spotify links (no keys needed), put in order, and each section played in order with Spotify's ad-free player (whole songs for Premium listeners, previews otherwise). (PR #23)
- **REQ-029** (`notes.txt` line 30): - [x] Let planners customize fields and workflows: custom fields on guests, vendors and tasks, and whole-wedding templates (tasks, schedule, budget plan, vendors, fields) to start new weddings from. (PR #23)
- **REQ-030** (`notes.txt` line 31): - [x] Venue layout inventory: a sidebar with seating tables not on a plan yet (tables made on the seating page appear there automatically) and pieces kept off the plan for later; place one, or all tables at once. (PR #22)
- **REQ-031** (`notes.txt` line 32): - [x] Several rooms or floors in the venue layout, each with its own size and unit; pieces move between rooms or to the inventory. (PR #22)
- **REQ-032** (`notes.txt` line 33): - [x] Categorizable budget amounts: suggested categories (venue, catering, attire, invitations, decorations…) that can be deleted and brought back, the wedding's own categories, and a planned amount per category. (PR #21)
- **REQ-033** (`notes.txt` line 34): - [x] The printable event-day schedule is black and white by default, laid out as an A4 page, with an "In colour" option next to the printable version link. (PR #21)
- **REQ-034** (`notes.txt` line 37): - [x] Wedding-specific templates for timelines, task lists, budgets, and vendor coordination. Checklist and timeline templates, and whole-wedding templates with the budget plan and vendors. (PR #23)
- **REQ-035** (`notes.txt` line 39): - [x] A dashboard showing each wedding's next deadlines, appointments, outstanding decisions, and budget status. Appointments (/appointments: date, times, place, who is coming, notes) on each wedding's dashboard, the calendar, search and the reminder email (not yet on the planner's all-weddings page). My defaults, as the question wasn't answered. (PR #25)
- **REQ-036** (`notes.txt` line 41): - [x] Vendor contacts, availability, proposals, notes, and key documents together. Contacts, notes, contract, files, ratings, and now availability on your date (free, holding it until a day, not free) and proposals (amount, valid until, a file, accepted or declined; never counted as money spent). Entered by whoever edits the wedding; my defaults. (PR #25)
- **REQ-038** (`notes.txt` line 45): - [x] Role-based collaboration for planners, assistants, couples, and vendors. Owner, editor (assistant), client, viewer, and now vendor: invited by the owner from the vendor's page, sees only their own page (contract, payments, files, proposals), the event-day schedule (details only on their own items), the venue layout and appointments linked to them. Never guests, money, tasks or other vendors. (PR #26)
- **REQ-039** (`notes.txt` line 47): - [x] Configurable reminders for meetings, deadlines, payments, and unanswered questions. Email summary of payments, tasks, decisions and appointments. In Settings each person picks every morning or Monday mornings, 1 to 30 days ahead, and which kinds. My defaults, as the question wasn't answered. (PR #25)
- **REQ-040** (`notes.txt` line 51): - [x] Planner dashboard date filters use APP_TIME_ZONE like the rest. (PR #20)
- **REQ-041** (`notes.txt` line 52): - [x] A vendor rating can be cleared. (PR #20)
- **REQ-042** (`notes.txt` line 53): - [x] Wrap-up tasks aren't added again by a member who uses another language. (PR #20)
- **REQ-043** (`notes.txt` line 54): - [x] Progress badge: its panel closes with Escape, a click outside, or 8 seconds without the pointer over it (never while keyboard focus is inside). (PR #20)
- **REQ-044** (`notes.txt` line 55): - [x] Celebrations: each milestone's big confetti plays once per wedding. (PR #20)
- **REQ-045** (`notes.txt` line 56): - [x] Files: a failed upload from a vendor page shows the error there; .docx/.xlsx files must contain a Word/Excel document without macros. (PR #20)
- **REQ-046** (`notes.txt` line 58): - [x] Library: names unique without regard to capitals; at most 30 questionnaires per wedding; a chosen answer can be cleared ("No answer"); a warning instead of overwriting when a partner saved answers meanwhile; long messages suggest Copy. (PR #20)
- **REQ-047** (`notes.txt` line 71): - [x] Vendors see real seating table names on the venue layout (your call: keep real names).
- **REQ-048** (`notes.txt` line 80): - [x] Guest RSVP page: each guest gets a private link to answer coming or not, meal, diet and needs (and name their plus-one if they have one), with an optional closing date; links can be replaced. Per guest for now, not per household. (PR #28)
- **REQ-049** (`notes.txt` line 81): - [x] Guest import from a spreadsheet: paste rows (tab, comma or semicolon separated; a header row in any of the four languages), see a preview with duplicates and problems flagged, then add. Paste only for now, no file upload. (PR #29)
- **REQ-050** (`notes.txt` line 82): - [x] Wedding website: a public page per wedding at /w/<address> (headline, welcome, date, venue, the day's schedule with times and places only, travel and hotel notes), in the wedding's colours, kept out of search engines. Guests answer through their own RSVP links (PR #28) rather than one shared link. (PR #30)
- **REQ-051** (`notes.txt` line 83): - [x] Gift and thank-you tracker: /gifts (who gave what, a guest or a name; when it arrived; thank-you sent), with the count of notes to send on the gift page and the after-the-wedding wrap-up card. No amounts. (PR #31)
- **REQ-052** (`notes.txt` line 84): - [x] Hotel room blocks: /hotels (rooms held, address, booking code and link, book-by date, notes, which guests stay where); book-by dates on the calendar and in the reminder email (a new "Hotel deadlines" choice, on for everyone who had every kind on). Travel notes are on the wedding website (PR #30). (PR #32)
- **REQ-053** (`notes.txt` line 85): - [x] Vendor comparison view: proposals of the same category side by side (amount, valid until, availability), to pick one quickly.
- **REQ-054** (`notes.txt` line 86): - [x] Accepting a proposal can fill the vendor's contract total (with a confirm), so the budget picks it up without retyping.
- **REQ-055** (`notes.txt` line 87): - [x] Appointment invites: an .ics calendar file for each appointment, so it can be added to phone calendars.
- **REQ-056** (`notes.txt` line 88): - [x] Day-of checklist mode: a big-button, phone-first view of the event-day schedule that ticks items off as they happen, working offline.
- **REQ-057** (`notes.txt` line 89): - [x] Budget "what if": try a different guest count or category plan and see the total before saving.
- **REQ-058** (`notes.txt` line 90): - [x] Planner time tracking: hours per client wedding, for planners who bill by the hour.
- **REQ-059** (`notes.txt` line 91): - [x] Activity log per wedding: who changed what and when (useful once several people edit). (Done as Planning → Activity: each change is the success message its author saw, kept with their name and time; personal pages are never logged.)
- **REQ-060** (`notes.txt` line 97): - [x] Event timeline times (tester_findings.txt, P0): an item from 10 PM to 1 AM was refused ("end before start"); it now ends the next day (up to 12 hours on) and every view says "(next day)". Times show the same on screen, print and day-of, whatever the browser's time zone (checked in Chromium set to Auckland). Not reproduced: 7:00-9:00 showing as 12:00 AM-9:00 PM. In Chrome a time typed without AM/PM stays empty and the form won't send; which browser or phone was it, and was the time typed or picked?
- **REQ-061** (`notes.txt` line 99): - [x] When I log out, the page does not reload until I refreh or click another tab, where it then asks me to login in.
- **REQ-062** (`notes.txt` line 159): [x] Built (leads PR): pipeline at /leads with stages, follow-up dates, and Book creating the client wedding. Next: a public inquiry form that creates leads ("Website submissions and leads").
- **REQ-063** (`notes.txt` line 160): [x] Built (inquiry form PR): each planner can turn on a public form at /inquire/<key>; inquiries become leads due that day, marked "From your inquiry form". Spam: hidden trap field, per-address limit, 50 a day per planner.
- **REQ-064** (`notes.txt` line 161): [x] Stripe billing: Solo/Professional/Agency, monthly or yearly (10x), 14-day trial, then planner features read-only (couple features keep working). Founding discount 40/30/20% for numbers 1-20/21-50/51-100, applied as Stripe coupons at checkout.
- **REQ-065** (`notes.txt` line 167): [x] Calendar: add, edit and delete events from /calendar (personal, or an appointment in a wedding you edit), and a private subscription link for Google, Apple and Outlook calendars (wedding days, appointments, your events, deadlines).
- **REQ-066** (`notes.txt` line 493): [x] Built (homepage and legal PR): Terms and Privacy pages with placeholders, linked from every footer and the sign-up form; the landing page leads with outcomes and has a pricing section ("No card needed to start"). Before launch: set LEGAL_BUSINESS_NAME, LEGAL_CONTACT_EMAIL and LEGAL_JURISDICTION and have the text reviewed by a lawyer.
- **REQ-076 and REQ-067** (`notes.txt` line 495): [x] Built (invoices PR): invoices in planner weddings, started from service packages in the Library or typed lines; deposit-and-installments schedule with due dates and balance; recorded payments and refunds with numbered receipts; printable invoice and receipts; void instead of delete once paid; clients read them; overdue and upcoming installments in the morning email.
- **REQ-068** (`notes.txt` line 497): [x] Built (side header PR): signed-in pages have the menu on the left on wide screens, with a button to hide it to a thin rail and bring it back; the choice is kept on the account. Phones keep the one-row header. Next: navigation customization in Settings.
- **REQ-069** (`notes.txt` line 499): [x] Built (menu customization PR): Settings > Menu lets each person hide, rename, move between groups, reorder and pin pages (pinned ones come first in their own group), rename and reorder groups, and give pages keyboard shortcuts ("g" then a letter or number); "Reset the menu" puts it back. Choices are kept on the account; pages a person cannot open never appear, Settings always stays, and a vendor's menu is fixed.
- **REQ-070** (`notes.txt` line 501): [x] Built (search engines PR, from the OpenSEO audit of 2026-12-04): every public page has its own description in all four languages; sign-in, sign-up, /start and /try are noindex (no padding, no canonical); /robots.txt and /sitemap.xml (home, privacy, terms) built from APP_URL. Re-audit after deploying (2026-12-05): no warnings left, only the five intended noindex notes. Follow-up from its review: robots.txt blocks only the webhook (feeds and unsubscribe links carry noindex instead), invitations, unsubscribe and /offline are noindex, draft legal pages are noindex and out of the sitemap, and the es/fr/pt descriptions were reworded.
- **REQ-071** (`notes.txt` line 505): [x] Built (minimized menu PR): every page starts with the side menu as a rail and its groups closed; opening it lasts for that page only (no saved choice; POST /settings/sidebar is gone, users.sidebar_collapsed is left unread and can be dropped later). Without JavaScript the open/close links use #site-nav and CSS :target.
- **REQ-072** (`notes.txt` line 506): [x] Built (delete a wedding PR): the owner can delete a wedding on Settings after typing its name; a wedding with invoices or anyone's logged time is kept (archive offered instead).
- **REQ-073** (`notes.txt` line 507): [x] Built (menu groups PR): Settings > Menu can add groups of your own (up to 10, named, empty until pages are moved in) and remove any group none of your pages is in, built-in ones included (a removed built-in group comes back if a page you can open later is still in it).
- **REQ-074** (`notes.txt` line 508): [x] Built (settings sections PR): Settings is grouped into Wedding, Account, Preferences and Your weddings, each folded until opened; cards move anywhere and sections up or down by the handle in their corner (drag or arrow keys), saved per person. Without JavaScript, "Arrange this page" does the same with numbers. Needs migration 041.
- **REQ-075** (`notes.txt` line 509): sidebar nav should default minimized, people should be able to delete or leave weddings, categorize settings on the same page for the user to hide or expand as much as they need without scrolling so much, and should be able to add or remove groups without pages under it.
- **REQ-006 and REQ-076** (`notes.txt` lines 489 to 495): "What I'd improve: 1. Change "Start now" on the button to "Create my free planner account" or "Claim my founding membership." The latter is particularly effective if the offer is genuinely being reserved. 2. Explain what the 40% lifetime discount actually applies to. 3. Add a short reassurance below the button: "No credit card required." 4. Consider adding a link to your Terms of Service and Privacy Policy. 5. Make sure the founding-member count is dynamically calculated and truthful."
- **REQ-077** (project thread, 2026-12-05): "In the Wedding repo, when a vendor is marked Booked, create its standard tasks (deposit, final payment, confirm arrival time) dated back from the wedding date; when a lead is booked, apply the planner's default template. No AI."
- **REQ-078** (project chat, 2026-12-08): "the confetti only shows on half the screen if I mark many items as complete in quick succession, if things are hit in quick succession the confetti animation should stack and the item fading from the top should increase in speed to allow the user to press faster"
- **REQ-079** (project chat, 2026-12-08): "choose more attractive color template options and limit the count to 3 templated options + your own colors"
- **REQ-082** (project chat, 2026-12-08): "The flash notifications should hover over the page and not affect the layout, when saving or marking something as done don't jump to the top again the page should stay where it is"
- **REQ-083** (project thread, 2026-12-08, one item of the owner's improvement list): "make the price plans much more specific on what features are available"
- **REQ-084** (project chat, 2026-12-08): "all non critical changes in settings should auto save instead"
- **REQ-092** (project chat, 2026-12-09): "Second priority is eliminating duplicate features like the color palette selection in settings (leaving the light and dark mode + company colors to overwrite a planner's personal color palette and not the whole wedding)"

## 5. Merge references (notes audit, 2026-12-09)

Pull requests that merged records written as "pending merge", read from GitHub on 2026-12-09. All merged into `main`.

| Record                                                           | Pull request |
| ---------------------------------------------------------------- | ------------ |
| REQ-082                                                          | #86          |
| CLD-002                                                          | #74          |
| REQ-078 (confetti)                                               | #88          |
| CLD-046                                                          | #67          |
| REQ-083                                                          | #89          |
| CLD-015                                                          | #65          |
| REQ-005 (part): emergency information                            | #65          |
| REQ-005 (part): setup and teardown checklists                    | #71          |
| REQ-005 (part): last-minute changes                              | #72          |
| REQ-005 (part): clear offline status, and REQ-005 closed         | #73          |
| CLD-052                                                          | #69          |
| REQ-079 (colour palettes; the pull request's title says REQ-078) | #87          |
| REQ-084                                                          | #90          |
| REQ-080                                                          | #91          |
| REQ-081                                                          | #92          |
| CLD-054                                                          | #66          |
| CLD-049, CLD-039, CLD-001, CLD-041                               | #75          |
| CLD-061 and QA-007                                               | #76          |
| CLD-067                                                          | #77          |
| CLD-068                                                          | #81          |
| CLD-069, CLD-007, CLD-010                                        | #82          |
| CLD-070, CLD-048 and QA-002                                      | #83          |
| CLD-071                                                          | #93          |
| CLD-072                                                          | #96          |
| CLD-073                                                          | #99          |
| CLD-074 (and the shared migration number 052)                    | #100         |
| REQ-090                                                          | #101         |
| REQ-091                                                          | #102         |
| CLD-062                                                          | #103         |
| CLD-076                                                          | #126         |
| CLD-075                                                          | #127         |
| CLD-101                                                          | #136         |
| CLD-102                                                          | #146         |
