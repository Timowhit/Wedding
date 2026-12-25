# Integrations and notifications

## 1. Purpose and scope

Every call to a third party (Stripe, Google sign-in, Spotify, Unsplash, SMTP), every scheduled job (reminder emails, trial cleanup), calendar exports (`.ics` downloads and the personal feed), and the wedding activity log. Stripe's billing rules are in [billing-and-entitlements.md](billing-and-entitlements.md).

## 2. Components and files

| Concern                | Where                                                                                                                                                                                                                         |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP helper            | `src/services/http.js`: `fetchJson` (5-second timeout), `ServiceError` (`not-configured`, `unavailable`, `not-found`), `httpsUrlOnHost`                                                                                       |
| Stripe                 | `src/services/stripe.js`                                                                                                                                                                                                      |
| Google sign-in         | `src/services/google.js` (Passport, `state` parameter), `src/controllers/auth.js`                                                                                                                                             |
| Spotify (music)        | `src/services/spotify.js` (`ARTWORK_HOSTS`, client credentials)                                                                                                                                                               |
| Unsplash (inspiration) | `src/services/unsplash.js` (`UNSPLASH_IMAGE_HOSTS`); feature hidden when not configured (`res.locals.features`)                                                                                                               |
| Email                  | `src/services/email.js` (`sendLoggedEmail`, `sendInBackground`, `settleEmails`, `setEmailTransport`, `sendInviteEmail`, `sendReminderEmail`, `escapeHtml`), `src/models/email-log.js`, nodemailer                             |
| Event emails           | `src/services/notifications.js` (`notifyInquiry`, `notifyRsvp`, `notifyDecisionAnswered`, `sendInvoice`, `notifyBilling`, `notifyEmailChanged`, `runTrialNotices`), `src/models/notifications.js`, `NOTIFY_KINDS`             |
| Reminder emails        | `scripts/send-reminders.js` → `src/services/reminders.js` (`runReminders`, `buildReminderMessage`) → `src/models/reminders.js`; `src/services/reminder-config.js`; `src/utils/unsubscribe.js`; `src/controllers/reminders.js` |
| Trial cleanup          | `scripts/cleanup-trials.js` → `deleteExpiredTrials` in `src/models/trials.js`                                                                                                                                                 |
| Calendar exports       | `src/utils/ics.js`, `src/controllers/appointments.js` (`/appointments/:id/calendar.ics`), `src/controllers/calendar-events.js` (`/calendar/feed/:token.ics`)                                                                  |
| Activity log           | `src/middleware/activity.js`, `src/models/activity.js`, `ACTIVITY_SECTIONS`/`ACTIVITY_SKIPPED_KEYS`/`ACTIVITY_WORDING` in `src/constants.js`                                                                                  |

## 3. Current implementation and data flow

### Third-party APIs

- Services call APIs with `fetchJson`, which times out after 5 seconds and turns network errors, non-2xx and non-JSON into `ServiceError`; controllers turn the reason into a translated message, and log details server-side only.
- Forms that save songs and photos send only an id. The server looks the details up (Spotify, Unsplash) and keeps image URLs only on the expected hosts (`httpsUrlOnHost`), which are the hosts the CSP allows. API keys never reach the browser.
- Music sections (REQ-086) are the wedding's own rows in `music_sections`: a default keeps its slug in `preset` and shows translated (`music.section.<slug>`) until someone renames it; a renamed or added one shows `name` as typed (1 to `MUSIC_SECTION_NAME_MAX` characters, unique per wedding whatever its case, at most `MUSIC_SECTIONS_MAX`). A wedding with none gets the six defaults the first time its music page loads (`findSections`), so every way of making a wedding starts the same, and deleting sections never brings them back; the last section cannot be deleted, and deleting one takes its songs. Forms and links name a section by its id, or a default's slug (older links), always resolved within the active wedding. Songs belong to a section through `music_tracks.section_id`; the old `section` text column is no longer read or written (CLD-104 drops it).
- The music page's "Copy songs for Spotify" (REQ-088) needs no Spotify call or key: each section's songs are listed as `https://open.spotify.com/track/<id>` links, one per line in the app's order, in a read-only text box with a Copy button (`data-copy` in `app.js`), and as plain text at GET `/music/export.txt?section=<slug>` (all sections without `section`; any member, active wedding only; an unknown section is 404). Spotify has no link that builds a playlist; pasting the lines into an empty playlist in the Spotify desktop app adds the songs in order, and the phone app does not accept the paste.
- The song search runs as the person types (REQ-085): `app.js` fetches GET `/music/search?q=`, which renders only `partials/music-results.ejs`. `searchTracks` answers a repeated search from memory for 5 minutes (at most 200 searches, no personal data), and a Spotify 429 shows `music.searchBusy`, which points to adding songs by link.
- Each optional integration has an `is…Configured()` check; without its settings the feature is hidden or answers `not-configured`, and nothing crashes.
- Google sign-in links an existing account only when Google reports the email as verified.

### Email

- `isEmailConfigured()` is `SMTP_HOST` being set (or a test transport). Without it, invite links are shown on Settings instead and no email is sent.
- Every email goes through `sendLoggedEmail` in `services/email.js`, which writes a row in `email_log` (never the subject or text) and never throws for a failed delivery (it throws only if the log itself cannot be written). A wedding's rows are listed on `GET /emails` (Sent emails, linked from Activity; CLD-050, owner decision 2026-12-20): kind, recipient, time and status, newest `SENT_EMAILS_SHOWN` (100), for the owner and its editors (the planner's team, or a partner in a couple's own wedding; `requireEmailLogReader`). Rows without a wedding (reminder digests, billing, email-changed) are never shown there. The nodemailer transport has 15-second connection, greeting and socket timeouts (`SMTP_TIMEOUT_MS`).
- Event emails (inquiry, RSVP, decision, invoice, billing, and the not-optional notice to the old address when an account's email changes) are built in `services/notifications.js` in the recipient's language; the recipient queries in `models/notifications.js` skip playground trials and people who turned that kind off (`users.notify_kinds`, `NOTIFY_KINDS`, Settings > Notifications).
- RSVP emails come one per answer (the default) or as one summary a day (`users.rsvp_email_mode`, `RSVP_EMAIL_MODES`, chosen on Settings > Emails; CLD-050). People on the summary are left out of `findRsvpRecipients`; `runRsvpDigests`, run by `scripts/send-reminders.js`, sends each of them one email listing the answers given in the weddings they own (not archived) since `users.rsvp_digest_sent_at`, or in the last `RSVP_DIGEST_FIRST_HOURS` for a first one. A person is marked only once their email is accepted, so a failed summary is retried with nothing lost; switching mode restarts the window at the switch, so an answer already emailed is never summarised again. An edited answer appears again with its latest values. The button opens the wedding's guest list when every answer is from one wedding, otherwise the app.
- A button to a page of one wedding (RSVP, decision, invoice) goes through `GET /wedding/:id/go?to=<path>` (`weddingLink`, CLD-050). When that wedding is already open it redirects to the page; otherwise it shows a confirmation whose button posts to `/wedding/switch` (CSRF-protected), so a link from another site never switches the open wedding by itself. Non-members are sent home, and only local paths are followed. Billing notices, which cannot be turned off, end with a line saying why they arrive (`notify.billingFooter`).
- An approval that added checklist tasks (CLD-073) adds a line to the "decision answered" email with how many were added and from which template; the email is sent only after the transaction that saved the answer and the tasks has committed.
- Emails triggered by a public form or a webhook go through `sendInBackground` so the response does not wait for SMTP. A notice that must go out once per event passes a `dedupeKey`. Invite emails are sent inside the owner's request.
- User-supplied text is escaped with `escapeHtml`; email HTML may use inline styles (email clients need them; the CSP rule is for app pages).
- Tests replace the transport with `setEmailTransport` and wait with `settleEmails`. Email `kind` values have no dot, so the translation test does not take them for keys.

### Automations (REQ-090)

- A planner's rules (`/automations`) run from two existing moments: a vendor becoming Booked (`addBookedVendorTasks` in `controllers/vendors.js`, also used by accepting a proposal), in the same transaction as the vendor change and the standard booked-vendor tasks (each rule in a savepoint, so a failing rule undoes only itself; CLD-051); and a decision approved (`processAnswer` in `controllers/decisions.js`), inside the answer's transaction, after the decision's own template (CLD-073).
- `runAutomations` (`controllers/automations.js`) skips couples' own weddings and weddings whose day has passed (`weddingToday()`, the wedding's zone). Each rule runs in a savepoint (`runRule` in `models/automations.js`): a `done` row in `automation_runs` is claimed first under a partial unique index, so a rule adds its template's tasks at most once per vendor or decision, also between two requests at once; a failing rule is rolled back alone, recorded as `failed` and logged with ids only, and the change that triggered it still saves. A failed run does not block a later one. Only the person whose own rule failed is told (an error flash); the history is on the Automations page.
- Automations send no email in this version.

### Reminder emails (scheduled job)

- `npm run reminders` runs once a day from a scheduler (Render Cron Job, ENG-001): today's digests, then the trial-ending notices (`runTrialNotices`, one per trial). It refuses to run without `SESSION_SECRET` (32+ characters, same as the web service) and an `http(s)` `APP_URL` (`reminderConfigProblems`).
- `models/reminders.js` builds each person's digest across their weddings with the same scoping as the calendar (memberships, no vendor role, no archived weddings), the same status rules as Payments due, decision and invoice permissions, and installments of open invoices (an open invoice with no installments counts as its balance due on `invoices.due_on`, CLD-036).
- A digest lists what is overdue or due within the person's chosen days (`reminder_days`). A weekly digest (Mondays, `REMINDER_WEEKLY_DAY`) stops the day before the same weekday one window later, counted from this week's Monday even when it is caught up later in the week (`windowDays` in `services/reminders.js`), so next Monday's items are only in next Monday's email (CLD-004).
- With the tasks choice, a digest also lists vendor holds (`availability = 'hold'`) that end within the window or have ended, unless the vendor is already booked or paid (CLD-006).
- Each person gets at most one email a day in `APP_TIME_ZONE` (`users.reminders_sent_on`); running twice sends nothing new. A failure for one person is logged, not marked, and retried the next day; the job exits non-zero only when nothing could be sent (`exitCodeFor`).
- The same run deletes `email_log` rows older than `EMAIL_LOG_RETENTION_MONTHS` (12, `purgeOldEmailLogs`; CLD-057, reasoning in notes.md "Important decisions"), even when SMTP is not set up. The privacy page says so.
- Last, the run checks delivery (CLD-059): `countRecentEmailOutcomes(EMAIL_ALARM_WINDOW_HOURS)` counts every email of the last 24 hours by kind, status and error code (never an address), and `emailDeliveryReport` raises the alarm when at least `EMAIL_ALARM_MIN_FAILED` (3) failed and they are at least half of the attempts. The alarm, or production (`NODE_ENV` unset counts as production) without SMTP, logs the kinds and error codes and ends the job with exit code 1, so Render's failure notification tells the owner (ENG-013). Bounces the provider reports later are not seen yet.
- `send` is injectable, so tests never send email.
- `users.reminder_emails` (default on) is the switch in Settings > Emails. Unsubscribe links carry `HMAC-SHA256(SESSION_SECRET, user id)`; `/reminders/unsubscribe` is CSRF-exempt because mail clients' one-click POSTs cannot carry a token. Changing `SESSION_SECRET` invalidates old links (people can still switch off in Settings).
- Operator setup: README "Reminder emails".

### Calendar exports

- `.ics` files come from `utils/ics.js`. Appointment downloads are member-scoped (`team` chain, so vendors get their own appointments) and `private, no-store`.
- The personal feed `/calendar/feed/:token.ics` (token only, rate-limited, `noindex`) carries titles, dates, times and places only (each wedding's appointments in that wedding's time zone, own events in `APP_TIME_ZONE`; see [dates-and-time-zones.md](dates-and-time-zones.md)): never notes, amounts or anything a viewer of the person's calendar page could not see. It is rate-limited per token, and a string that cannot be a token per address. Entries carry `SEQUENCE` and `LAST-MODIFIED` from their row's `created_at`/`updated_at` where the row keeps both (not the wedding day or hotel deadlines). Follow-up: CLD-024.
- One token, several feeds (CLD-024): `?kinds=` (comma-separated, from `FEED_KINDS`) and `?wedding=<id>` narrow the feed (`readFeedOptions` in `validators/calendar.js`). Unknown kinds are dropped and none left means everything; the wedding is only a filter on `findCalendarEntries`, so a wedding the owner is not in gives an empty feed, and one wedding leaves out personal events. The Calendar page builds these links with a GET form (`feed_kinds`, `feed_wedding`), so it works without JavaScript. A new token ends every link at once.
- Calendar files and the feed send times in UTC and name the zone in `X-WR-TIMEZONE` (the wedding's for an appointment file, the app zone for the feed) as a display hint only. Event UIDs end in `@forever-planner`, not the site's host, on purpose: a UID must never change, and the host will change when the app moves to its own domain (SHR-001), which would duplicate every event already in people's calendars.

### Activity log

`middleware/activity.js` records a POST's success flash just before its redirect, for keys whose section is in `ACTIVITY_SECTIONS`. A new wedding section adds its prefix there; a personal page (settings, templates, library, time) never does. `tests/unit/activity-coverage.test.js` fails on a success message whose section is in neither `ACTIVITY_SECTIONS` nor its list of sections left out on purpose, so each new section is decided. Success keys that changed nothing go in `ACTIVITY_SKIPPED_KEYS`, and a message whose `count` is 0 ("0 songs removed") is never logged. Stored entries outlive their keys: a removed key or section shows as a plain "Something was changed", so renaming a logged key loses its wording in old entries. A failed log write is reported and never blocks the change. `/activity` pages newest first on `(created_at, id)` with a `before=<timestamp>~<id>` cursor, so entries with the same timestamp are never dropped between pages (a bare timestamp from an older link still works). It hides `invoices.*` entries from people who cannot see invoices, in the query itself (`findActivity`'s `hiddenSections`), so their pages are as full as anyone's (CLD-036). Day-of mode reads the same log for its "last-minute changes" (`findRecentActivity`, the keys in `DAY_OF_CHANGE_KEYS`, last 24 hours, at most 10): members only, never vendors, who cannot read the log. A schedule removal is logged as `schedule.removedNamed` with the item's title; older entries keep `schedule.removed`. A message that reads wrongly out of context (second person, a bare "Saved.", a removal with no name) gets log wording in `ACTIVITY_WORDING` (`activity.log.*` keys): the log shows it only when the entry holds every value it names (`activityWording` in `src/utils/activity-wording.js`), so older entries keep their message. Removals of guests, vendors, tasks, expenses, decisions, appointments, gifts, room blocks, files, songs, payments (the vendor's name), proposals, colours, custom fields, seating tables, labelled layout pieces, inspiration photos with a description and invoices (their number) carry the name (the delete models return it), shown in the log but not in the flash. A value the app translated for the author (a default budget category, room or music section) is stored with its translation key under `_raw` (`withRawVars` in `src/utils/activity-wording.js`), and `/activity` translates it again in the reader's language (`readerVars`); a name someone typed is stored as typed. A new flash value built with `req.t` should do the same. A change with no success message of its own (ticking or unticking a task, applying a whole-wedding template, dragging a piece on a plan, which answers JSON) is noted with `noteActivity(req, key, vars)` and logged before the redirect or JSON answer, in place of any message; a failed answer (400) logs nothing. Drags pass `collapseMinutes` (`DRAG_LOG_MINUTES`), so a move that repeats the wedding's latest entry (same person, piece and name) within that time is not added again. Each entry keeps its author's name as it was then, except that a trial's entries take the person's name when the trial becomes their account (`convertTrial`), so they never read "Guest". The owner's changes to the wedding's details, invites (email, share link, planner hand-over, removal), colleagues, roles and members, and a person joining or taking over the wedding, come from otherwise personal sections, so they are logged one key at a time (`ACTIVITY_SETTINGS_KEYS`, shown under Settings), only on routes marked with `logWeddingSettings` (the `weddingSettings` chain) or by the invite controller in the wedding joined: the agency's invites set the same keys with another wedding open. Their values are never stored, because they hold invited emails and founding numbers. Follow-ups: CLD-011.

## 4. Rules and invariants

1. A new third-party API goes in `src/services/`, through `fetchJson` (or a client with an explicit timeout), throws `ServiceError`, and has an `is…Configured()` check. Its hosts are added to the CSP only as narrowly as needed.
2. Never trust URLs, prices or ids from a form for external data; look them up server-side by id.
3. Jobs are idempotent per day, isolate per-person failures, and use `todayIso()`.
4. Every outgoing message is in the recipient's language, escapes user text, and respects the person's opt-out.
5. Tests inject `send` or `setEmailTransport` and fake `fetch`; they never reach SMTP, Stripe, Google, Spotify or Unsplash.
6. Never log tokens, email bodies, guest data or payment data. Log an error's `message` or `code`, never the whole error object: a PostgreSQL error's `detail` quotes row values. Request errors go through `logRequestError` in `src/middleware/errors.js`.
7. A new email goes through `sendLoggedEmail` (with a `dedupeKey` when it must go out once), respects `notify_kinds`, and is sent with `sendInBackground` when a public form or webhook triggers it.

## 5. Dependencies

Authorization (digest and feed scoping), financial calculations (amounts in digests), time zones (`APP_TIME_ZONE`, each wedding's `time_zone`), i18n (`email.*`, `reminders.*` keys in all four languages), CSP in `src/app.js`, Render cron configuration (owner actions ENG-001, ENG-004).

## 6. Common mistakes

- Calling `fetch` directly without a timeout.
- Building an email digest with its own money or permission logic instead of the shared models.
- Adding a CSRF exemption instead of a signed token for a new email link.
- Logging a whole provider response that contains personal data.

## 7. Failure scenarios and recovery

| Failure                               | Behaviour                                                                                       |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Spotify or Unsplash down, slow or 404 | translated message on the page; nothing saved                                                   |
| Integration not configured            | feature hidden or a "not configured" message                                                    |
| SMTP missing                          | invite link shown on Settings; reminders and notices send nothing                               |
| SMTP down or slow                     | 15-second timeout; `email_log` row marked failed; the request or job carries on                 |
| One reminder address refused          | logged; retried tomorrow; others still sent                                                     |
| Activity log write fails              | logged; the change and redirect still happen                                                    |
| Webhook problems                      | see [billing-and-entitlements.md](billing-and-entitlements.md#7-failure-scenarios-and-recovery) |

## 8. Tests and verification

`tests/integration/services.test.js`, `tests/integration/email-notifications.test.js`, `tests/integration/reminders.test.js`, `tests/integration/reminder-choices.test.js`, `tests/unit/reminder-message.test.js`, `tests/unit/ics.test.js`, `tests/integration/appointment-ics.test.js`, `tests/integration/calendar-feed.test.js`, `tests/integration/activity.test.js`, `tests/unit/activity-middleware.test.js`, `tests/integration/dj.test.js`. Manual device checks of calendar files are owner tasks (ENG-005).

## 9. Related documentation

README "Reminder emails" and "Security Notes" · [authorization-and-tenancy.md](authorization-and-tenancy.md) · [billing-and-entitlements.md](billing-and-entitlements.md)
