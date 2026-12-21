# Dates and time zones

## Purpose and scope

Which calendar day "today" is, and which moment a wedding's times mean, for every wedding page, calendar export, public link and job. Money rules that use "today" are in [financial-calculations.md](financial-calculations.md); calendar files and jobs in [integrations-and-notifications.md](integrations-and-notifications.md).

## Components and files

| Area             | Files                                                                                                                                                                                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Helpers          | `src/utils/today.js`: `todayIso`, `dayIso`, `appTimeZone`, `weddingTimeZone`, `weddingToday`, `canonicalTimeZone`, `timeZoneNames`                                                                                                                                                            |
| A wedding's zone | `weddings.time_zone` (migration `058_wedding_time_zone.sql`), loaded by `findWeddingForMember`/`findWeddingsForUser`                                                                                                                                                                          |
| Setting it       | Settings > Wedding details (owner only): `validateWedding`, `updateWedding`, `src/views/settings/details.ejs`; when creating a wedding (welcome page, Settings > New wedding, planner dashboard): `createWedding`/`createClientWedding`; one select, `src/views/partials/time-zone-field.ejs` |
| Times on screen  | `formatTime`/`formatDate` in `src/utils/format.js` (wall-clock, never shifted); `<body data-time-zone>` for offline times; `partials/zone-note.ejs` + `[data-zone-note]` in `app.js` for the zone note                                                                                        |

## Current implementation

- Two zones exist. The **app zone** is `APP_TIME_ZONE` (UTC when unset or unknown). A **wedding's zone** is its `time_zone` (an IANA name such as `Europe/Lisbon`), or the app zone when that is NULL (CLD-082, 2026-12-09). Every wedding that existed before migration 058 has NULL, so nothing moved. A couple or planner can choose the zone when creating a wedding (CLD-098, 2026-12-20); left blank it is NULL, and a booked lead's wedding starts NULL too. Appointment times (appointments page, dashboard, vendor home, planner wedding cards) carry a hidden "(Europe/Lisbon time)" note that `app.js` shows when the device's UTC offset on that day differs from the wedding zone's; without JavaScript it stays hidden, since only the browser knows the device's zone.
- On a wedding's own pages, day rules use `weddingToday(req.wedding)`: overdue payments and invoices, payments due, "Mark paid" and "thanked" dates, the checklist, schedule, appointments, hotels, decisions and proposals pages, the dashboard and vendor home countdown, the wrap-up page, automations' "wedding day has passed" check and message templates' days left. `daysUntil` takes that `YYYY-MM-DD`.
- Appointments leave "Coming up" (the appointments page, the dashboard and the vendor home) when they end, not at midnight: `weddingNow(wedding)` gives the wedding's date and `HH:MM`, and `models/appointments.js` compares it with the end time, the next day's for one that runs past midnight, an hour after a start with no end (`APPOINTMENT_DEFAULT_MINUTES`, also the `.ics` length), and the whole day for one with no time (CLD-003).
- Schedule items are times of day with no date. An end earlier than the start ends the next day, up to 12 hours on (`endsTooLate`), and shows "(next day)". The event day starts at `SCHEDULE_DAY_STARTS_AT` (05:00): within each part of the day, an item starting earlier (a 1 AM shuttle) is listed after the evening, on the timeline, in day-of mode and on the guest website (`afterMidnight` in `models/schedule.js`, CLD-016).
- Public RSVP links close after `rsvp_closes_on` in the wedding's zone (`findRsvpGuest` returns `time_zone`); the answered day is shown in that zone too.
- Calendar exports: an appointment's `.ics` and the wedding's appointments in the personal feed are sent as UTC from the wedding's wall-clock times in its zone (`buildCalendarFeed` takes a `timeZone` per event). A person's own calendar events stay in the app zone.
- The activity log and day-of "last-minute changes" give each entry's day and time in the wedding's zone, worked out in Node (`withLocalTimes` in `models/activity.js`), not with PostgreSQL's `AT TIME ZONE`, because the zone list comes from Node and PostgreSQL's may differ.
- `<body data-time-zone>` is the wedding's zone on its pages (`exposeWedding`), otherwise the app zone; offline status times use it (CLD-047).
- Views across weddings call an item overdue (or due within a window) by the day where its wedding is (CLD-098, 2026-12-21): the daily reminder digest, the planner dashboard (overdue tasks, deadlines, next appointment, upcoming/past split, overdue payments), the business view's weddings at risk (overdue tasks, decisions, vendor payments and client installments, and "in N days") and payments due across weddings. They take the app's day and shift it per zone (`zoneDays`/`zoneDayOf` in `utils/today.js`); SQL reads each wedding's day through `weddingDaySql` and `findMemberZoneDays` in `models/weddings.js`, or a `unnest(ids, days)` join in the digest. Month and window figures ("this month", the next 30 days, revenue), and when the reminder job runs, stay on the app's day.
- Account pages and the rest use the app zone: calendar page, leads, time tracking, the inquiry form's daily limit and the trial job.

## Rules and invariants

- Never use `new Date()`'s local date or `CURRENT_DATE` for a day rule. Use `weddingToday(wedding)` where one wedding is in view, `todayIso()` (app zone) otherwise.
- Schedule, appointment and event times are wall-clock `HH:MM` and are shown as typed. Only calendar exports convert them, using the wedding's zone.
- Only named zones from `timeZoneNames()` (Node's list plus `UTC`) are saved, in the runtime's spelling (`canonicalTimeZone`). Bare offsets such as `+05:00` are refused: they ignore daylight saving.
- A stored zone this runtime no longer knows falls back to the app zone (`weddingTimeZone`), never to an error.
- Changing a wedding's zone changes only how its times are exported and which day is "today"; stored dates and times are never rewritten.

## Common mistakes

- Passing no `today` to a model whose default is `todayIso()` from a wedding page: pass `weddingToday(req.wedding)`.
- Building a wedding-like object for a service (for example `sendInvoice`) without `time_zone`: the app zone is used silently.
- Formatting a timestamp in SQL with a wedding's zone.

## Failure scenarios

- `APP_TIME_ZONE` unset: the app zone is UTC; weddings with their own zone are unaffected.
- A time that does not exist locally (02:30 on the night clocks go forward) is exported at the offset found before the change; calendars show it an hour later. An ambiguous time (the repeated hour in autumn) is exported as the first one.

## Tests and verification

`tests/integration/wedding-time-zone.test.js` (setting, refusal, roles, DST in Lisbon, midnight and the date line in Auckland, the feed with two zones, the activity log, RSVP closing), `tests/unit/utils.test.js` ("wedding time zones"), `tests/unit/validators.test.js`, `tests/unit/ics.test.js`, `tests/integration/rsvp.test.js`, `tests/integration/planner.test.js` (app zone across weddings), `tests/integration/wedding-time-zone.test.js` and `tests/unit/utils.test.js` (each wedding's day across weddings, CLD-098), `tests/integration/appointments.test.js` (when an appointment leaves "Coming up").

## Related documentation

[financial-calculations.md](financial-calculations.md), [integrations-and-notifications.md](integrations-and-notifications.md), [offline-and-caching.md](offline-and-caching.md); follow-up CLD-098 in [notes/actions.md](../../notes/actions.md).
