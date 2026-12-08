# Tester findings

QA records for Forever Planner: the single place where findings are described and classified. Implementation work for a finding is a task in [actions.md](actions.md) that cites the finding ID; resolved findings move to [archive.notes.md](archive.notes.md).

## Source and caveats

- The findings come from an AI reviewer's walkthrough of a screen recording of the app, pasted into the original `tester_findings.txt`. No tester name or build version was recorded.
- The reviewer wrote "this might be a recording-specific input or timezone issue". Treat each finding as a lead to check, not a confirmed bug, until its status says otherwise.
- Statuses were checked against the code on 2026-12-05 (commit `7a7ae6f`). Tests were read but not run.
- Classification: **Defect** (behaves wrongly), **Improvement** (existing behaviour worth making better or checking), **Enhancement** (optional new capability).

## 1. Unresolved defects

### QA-001: Event timeline shows the wrong times (original symptom not reproduced)

- **Classification:** Defect, priority P0 ("a wedding planner cannot afford incorrect event times"). **Status:** Needs Verification (not reproduced).
- **Affected:** the event-day schedule, its printed version and the day-of view: `src/validators/schedule.js`, routes `/schedule`, `/schedule?print=1`, `/schedule/day`.
- **Steps (as reported):** enter an event beginning at 7:00 and ending at 9:00.
- **Expected:** 7:00 AM to 9:00 AM on screen, in print and offline.
- **Actual (as reported):** the timeline and printed schedule appeared to show 12:00 AM and 9:00 PM.
- **Findings so far:** not reproduced. In Chrome a time typed without AM or PM stays empty and the form will not send, which may explain the recording. The related overnight problem is fixed (QA-001a in the archive). On 2026-12-05 it was tried again in Chromium (typed with and without AM or PM) and through the server, and not reproduced. `tests/integration/schedule.test.js` now checks 7:00 to 9:00 AM and 7:00 to 9:00 PM on the schedule, print view and day-of mode, in all four languages and with the server in three time zones. Offline copies are saved server pages, so they cannot differ.
- **Test cases requested:** 7:00 AM to 9:00 AM and 7:00 PM to 9:00 PM (covered); events crossing midnight (covered); different time zones (covered for the server's zone; the browser's zone does not change server-rendered times); offline versus online (offline shows the saved server page); printed versus on-screen (covered). All in `tests/integration/schedule.test.js`.
- **Question for the tester:** which browser or phone, and was the time typed or picked? (see [notes.md](notes.md) "Outstanding questions")
- **Implementation task:** CLD-047.

### UX/UI audit of 2026-12-08: how these findings were made

QA-007 to QA-019 come from a UX/UI audit by Claude on 2026-12-08 (commit `f5927e0`). The app ran locally with a seeded couple's wedding and was driven in Chromium (Playwright) at phone (390 px, touch), tablet (820 px), desktop (1280 px) and 200 % zoom (640 px), in light and dark mode, in all four languages, with axe-core checks on 25 signed-in and 8 public pages. Not checked: real phones and screen readers (ENG-006), JavaScript turned off, custom colour palettes on screen (only their contrast tests), the `edit-*` pages, the published website and RSVP pages, and print. The suggested priorities are Claude's; the owner sets the real ones. Screenshots were taken but are not kept in the repository.

What passed: no missing labels or names apart from QA-009; every light-mode page meets AA contrast; no page scrolls sideways apart from `/files` (QA-008), in any language; colours come only from tokens; `prefers-reduced-motion` turns off all motion.

### QA-007: Guest page markup is broken: the guest list can disappear, and two forms fail

- **Classification:** Defect, confirmed (reproduced in Chromium). **Suggested priority:** P0 (the guest list, a core page, is hidden for any wedding whose guests all have RSVP links). **Status:** Not Started.
- **Affected:** `/guests`; `src/views/guests.ejs` lines 44 to 52: the "Answers close on" `<form>` and the "Guest RSVP links" `<details>` are never closed.
- **Steps:** add guests, press "Create links for all guests", reload `/guests`.
- **Expected:** the guest list shows below the RSVP and import panels; saving "Answers close on" and "Import guests from a spreadsheet" both work.
- **Actual:** (1) the guest list section is inside the RSVP links panel, which starts closed once every guest has a link, so the page shows no guests at all until that panel is opened; (2) the import form is nested inside the close-date form, so its button posts to `/guests/rsvp-settings`; (3) that form then holds two `_csrf` fields, so both "Save" (close date) and the import "Preview" return 403 "Form expired". Integration tests post to the routes directly, so they did not catch it. A sweep of 33 other pages found no other nested forms.
- **Smallest fix:** add `</form>` and `</details>` after line 51, plus a regression test that renders `/guests` and checks the guest list is outside `details.rsvp-links` and that no form carries two `_csrf` fields.
- **Implementation task:** CLD-061.

### QA-008: The file upload field makes the page scroll sideways on phones

- **Classification:** Defect, confirmed. **Suggested priority:** P2. **Status:** Not Started.
- **Affected:** `/files` and every page using `partials/file-upload-form.ejs`; `.upload-form input[type='file']` in `public/css/main.css` (line 3445) has padding but no width limit.
- **Actual:** at 390 px the field is 42 px wider than the card and the whole page scrolls sideways, in all four languages.
- **Smallest fix:** `width: 100%; max-width: 100%; min-width: 0;` on that rule.
- **Implementation task:** CLD-062.

### QA-009: The home link has no accessible name when only the rings show

- **Classification:** Defect, confirmed (axe `link-name`, serious, on every page at phone width). **Suggested priority:** P2. **Status:** Not Started.
- **Affected:** `.brand` in `partials/header.ejs` line 40. The logo SVG is `aria-hidden` and `.brand__name` is `display: none` under 30rem, between 66rem and 84rem, and in the collapsed side rail (every signed-in desktop page), so screen readers announce an unnamed link.
- **Smallest fix:** hide the name with the `visually-hidden` class instead of `display: none`, or give the link an `aria-label`.
- **Implementation task:** CLD-063.

### QA-010: The wedding switcher shows almost no keyboard focus

- **Classification:** Defect, confirmed by reading. **Suggested priority:** P2. **Status:** Not Started.
- **Affected:** `.wedding-menu__option:focus-visible` in `public/css/main.css` (lines 723 to 727) removes the outline and only changes the background to `--surface-2`, about 1.1:1 against the menu, below the 3:1 a focus indicator needs.
- **Smallest fix:** keep the shared `3px solid var(--focus)` outline on `:focus-visible` (hover can keep the background).
- **Implementation task:** CLD-064.

### QA-011: Days outside the month are too faint in dark mode

- **Classification:** Defect, confirmed (axe `color-contrast`). **Suggested priority:** P3. **Status:** Not Started.
- **Affected:** `/calendar` month grid on tablet and desktop in dark mode; `.month-grid__day--outside` (`opacity: 0.6`, line 2843) gives 4.0:1 where text needs 4.5:1.
- **Smallest fix:** drop the opacity and use `--text-muted` alone, or mark those numbers decorative if they carry no information.
- **Implementation task:** CLD-065.

### QA-012: The task progress ring overlaps page titles on phones

- **Classification:** Defect, confirmed on screen. **Suggested priority:** P3. **Status:** Not Started.
- **Affected:** `.task-badge-dock` (absolutely placed, `public/css/main.css` line 2973) sits over the right end of each page heading at 390 px, for example "dashboard" on the dashboard.
- **Smallest fix:** reserve space for it on narrow screens (padding on the page header) or move it into the header bar.
- **Implementation task:** CLD-066.

## 2. Accepted improvements

Accepted because the advisor's P0 or P1 priority list names them and the owner followed that list.

### QA-005: Mobile usability on real phones

- **Classification:** Improvement (manual test). **Status:** Not Started.
- **Affected:** the seating chart, venue editor, guest list, long forms, and above all the mobile event-day schedule.
- **Concern (as reported):** the layout is responsive, but these screens should be tried on actual phones.
- **Implementation task:** ENG-006 (a manual check; new defects found become new QA IDs).

## 3. Optional enhancements

These are suggestions. They are not defects and are only built if the owner asks.

### QA-002: Budget terminology should be consistent

- **Classification:** Improvement (verification). **Status:** Needs Verification.
- **Affected:** the budget and vendor payment pages; `src/models/payments.js`.
- **Concern (as reported):** committed, paid, still owed and remaining must be defined consistently, and "remaining" must not be confused with outstanding vendor payments.
- **Findings so far:** the model defines committed (Booked counts in full; Declined counts only what was paid), paid, owed (committed minus paid) and remaining (budget limit minus vendor commitments and expenses) as separate figures. Not checked: how the page labels and explains them in all four languages.
- **Implementation task:** CLD-048.

### QA-004: Venue layout for larger venues, with export or print

- **Classification:** Enhancement. **Status:** Not Started.
- **Affected:** `/layout`, `src/controllers/layout.js`, `src/validators/layout.js`.
- **Concern (as reported):** test whether the room grid and movable seating elements work for larger venues and whether the layout can be exported or printed as a useful floor plan. The advisor listed "floor plan exports" as P2.
- **Findings so far:** several rooms or floors and an inventory exist; no print or export route exists (verified).
- **Implementation task:** REQ-001.

### QA-006: Event-day mode could add more

- **Classification:** Enhancement, priority P1 for offline improvements, with the warning "prioritize reliability over adding more features". **Status:** Needs Verification (partly built).
- **Affected:** `/schedule/day`, `src/views/day-of.ejs`, `public/sw.js`.
- **Requested (as reported):** large readable timeline entries; current and upcoming activities; vendor contact shortcuts; setup and teardown checklists; emergency information; last-minute changes; clear offline availability indicators.
- **Findings so far:** the day-of page has progress, the next item, done and undo, and a needs-connection state; the schedule has vendor contacts and contingency notes. No emergency information or setup and teardown checklists were found. Ticks need a connection (CLD-015).
- **Update 2026-12-05:** emergency information (venue contact, nearest hospital, notes, booked vendors' phones) and offline ticks are built (archived: CLD-015 and the REQ-005 emergency record). Still missing: setup and teardown checklists and a last-minute-changes view (REQ-005).
- **Update 2026-12-08:** everything requested is built: setup and teardown checklists (PR #71), last-minute changes (PR #72) and a clear offline status on day-of mode (PR #73), on top of the emergency information and offline ticks. Stays Needs Verification until checked on a real phone (ENG-006); REQ-005 is archived.
- **Implementation tasks:** REQ-005, CLD-015.

### UX/UI suggestions from the audit of 2026-12-08

How these were found is under QA-007. These are suggestions, not approved work: none has a task until the owner asks for it.

#### QA-013: Delete looks the same as Edit on touch screens

- **Classification:** Improvement (risk of deleting by mistake). **Suggested priority:** P2. **Status:** Not Started, needs owner review.
- **Evidence:** `partials/row-actions.ejs` puts Edit and Delete side by side as plain text; `.link-action--danger` (`main.css` line 1353) turns red only on hover, which phones do not have. The confirmation is only in `app.js` (line 368), so without JavaScript a tap deletes at once, and deletes cannot be undone.
- **Smallest change:** show Delete in `--danger` colour at all times and widen the gap between the two.

#### QA-014: Settings > Menu is cut off on phones

- **Classification:** Improvement (usability). **Suggested priority:** P2. **Status:** Not Started, needs owner review.
- **Evidence:** at 390 px each group's table (page, name, group, position, show, pin, shortcut) is wider than its card; the Group and later columns are cut off with no sign that the table scrolls, and its checkboxes are 13 px.
- **Smallest change:** under 40rem, show each page as a small stacked block (as the guest and vendor lists already do), with larger checkboxes.

#### QA-015: On phones the main list starts far down the page

- **Classification:** Improvement (subjective). **Suggested priority:** P2. **Status:** Not Started, needs owner review.
- **Evidence:** on `/guests` the five stat tiles, the add panel, RSVP links and import come before the list (with the RSVP panel open the first guest is about 1,100 px down); on `/budget` five summary tiles stack one per row (about 430 px) before the budget form. Stat tiles wrap three and two, leaving a gap.
- **Smallest change:** a two-column stat grid on phones, and setup panels (RSVP links, import) closed by default or moved below the list.

#### QA-016: Buttons and folding sections are styled in several ways

- **Classification:** Improvement (consistency). **Suggested priority:** P3. **Status:** Not Started, needs owner review.
- **Evidence:** a form's main "Save" is `btn-primary` on 21 forms, `btn-secondary` (filled green) on others such as "Save budget", and `btn-ghost btn-small` for "Answers close on". Folding sections use three markers: a round "+" (add panels), the native triangle (RSVP links, import, "Arrange this page") and a chevron (Settings sections). `main.css` also has 20 font sizes and 10 different breakpoints without tokens.
- **Smallest change:** one rule written into `frontend-and-accessibility.md`: the main action of a form is `btn-primary`, others `btn-secondary` or ghost; one disclosure marker; later, type-scale and breakpoint tokens.

#### QA-017: Copy and placement that could confuse

- **Classification:** Improvement (copy). **Suggested priority:** P3. **Status:** Not Started, needs owner review.
- **Evidence:** "Manage templates" (checklist templates) is the first line of the Appearance card (`settings/appearance.ejs` line 4); day-of mode states the offline status twice (the green banner, then "Saved for offline…" just below); the calendar's month bar holds a search of the whole app whose placeholder is cut off at 390 px; the Settings page always shows the drag instructions above its sections.
- **Smallest change:** move the templates link to the checklist card or Settings section it belongs to; keep one offline status line; move search out of the calendar toolbar; show the drag hint only inside "Arrange this page".

#### QA-018: Small touch targets

- **Classification:** Improvement (accessibility). **Suggested priority:** P3. **Status:** Not Started, needs owner review.
- **Evidence:** the footer "Terms of service" and "Privacy policy" links are 22 px tall on phones, and the checkboxes on Settings (notifications, reminders) and Website are 13 to 18 px, below the 44 px `--target` the stylesheet uses for other controls on touch screens.
- **Smallest change:** give these the same `min-height: var(--target)` treatment under `(pointer: coarse)`.

#### QA-019: The wedding name is cut short with room to spare

- **Classification:** Improvement (subjective). **Suggested priority:** P3. **Status:** Not Started, needs owner review.
- **Evidence:** the wedding chip in the header is capped at 11rem (`main.css` line 476), so "Ana & Bartholomew-Fitzgerald's Wedding" shows as "Ana & Bartholom…" even at 640 px with half the bar empty.
- **Smallest change:** let the chip grow to the free space (`flex: 1; min-width: 0; max-width: none`) and keep the ellipsis.

## 4. Deferred findings

None. (AI features were advised against for now; that is a roadmap decision, REQ-003, not a finding.)

## 5. Invalid or duplicate findings

None. For history, the reviewer's first reading of QA-001 as a possible "recording-specific input or timezone issue" is recorded inside QA-001.

## 6. Observations that were not findings

Recorded in [notes.md](notes.md) instead of here: praise for the offline event-day schedule, the planner-to-couple invitation system and the reusable planning infrastructure (positioning), and the advisor's development priority table P0 to P2 (see "Upcoming projects" and "Planning and dependencies").
