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

### Other unresolved defects

None confirmed. The only other open items are verifications and enhancements below.

## 2. Accepted improvements

Accepted because the advisor's P0 or P1 priority list names them and the owner followed that list.

### QA-003: Invitation roles and permissions need an audit

- **Classification:** Improvement (verification), priority P0 ("customer data security"). **Status:** In Progress.
- **Affected:** invitations and roles: `src/middleware/wedding.js` (`ROLE_RANK`, `assignableRoles`, `decisionPermissions`), `src/controllers/invites.js`, `/settings/invites`, `/settings/members/:userId/role`.
- **Concern (as reported):** the invitation system offers editor and assistant roles; verify exactly what each role can access, edit, delete and invite, and that couple accounts never receive planner-level permissions.
- **Findings so far:** tests cover viewer, editor, client-versus-couple role offers and vendor refusal (`tests/integration/collaboration.test.js`, `tests/integration/vendor-role.test.js`). No role-by-role matrix exists, and no test proves one planner cannot reach another planner's data across every route.
- **Implementation task:** CLD-046.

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
- **Implementation tasks:** REQ-005, CLD-015.

## 4. Deferred findings

None. (AI features were advised against for now; that is a roadmap decision, REQ-003, not a finding.)

## 5. Invalid or duplicate findings

None. For history, the reviewer's first reading of QA-001 as a possible "recording-specific input or timezone issue" is recorded inside QA-001.

## 6. Observations that were not findings

Recorded in [notes.md](notes.md) instead of here: praise for the offline event-day schedule, the planner-to-couple invitation system and the reusable planning infrastructure (positioning), and the advisor's development priority table P0 to P2 (see "Upcoming projects" and "Planning and dependencies").
