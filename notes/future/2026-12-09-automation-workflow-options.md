# Automation and workflow options for planners

- **Status:** PROPOSED. Nothing in this document is approved, scheduled or built. An option becomes work only when the owner approves it and it gets a task ID in [actions.md](../actions.md).
- **Date:** 2026-12-09, checked against `main` at commit `ec5e19a`.
- **Source:** the owner's message in the project chat on 2026-12-09, after the priority list: "starting a focus on further automation/workflow creation options for the user". This document gathers the automation ideas already scattered through the records (task follow-ups, the advisor's roadmap, the [planner automations spec](2026-12-09-planner-automations.md)) into one list, so the owner can pick what comes next.
- **Method:** read `notes/actions.md`, `notes/notes.md`, the specs in `notes/future/`, `AUTOMATION_TRIGGERS` and `NOTIFY_KINDS` in `src/constants.js`, and `src/models/automations.js`. No code was changed and no tests were run.

## 1. What already runs by itself

| Automation                                                                         | Record                   | Needs the owner to turn it on                      |
| ---------------------------------------------------------------------------------- | ------------------------ | -------------------------------------------------- |
| Booked vendor gets three standard tasks; a planner's default wedding template      | REQ-077                  | No                                                 |
| Approved decision adds the checklist template the planner chose for it             | CLD-073                  | No                                                 |
| Planner's own rules: vendor booked or decision approved adds a template's tasks    | REQ-090 (W1)             | No (Professional and Agency)                       |
| Daily or weekly reminder emails; trial-ending notice                               | REQ-039                  | Yes: SMTP settings and a Render Cron Job (ENG-001) |
| Event emails: new inquiry, RSVP, answered decision, invoice sent, billing problems | CLD-019, CLD-034         | Yes: SMTP settings (ENG-001)                       |
| Daily clean-up of idle playground trials                                           | `npm run cleanup-trials` | Optional Cron Job (ENG-004)                        |

**Usable now with no code:** ENG-001 turns on every email above. Until it is done, reminders and event emails are built but silent. It is also the job that time-based rules (option B) would run in.

## 2. Options, smallest and safest first

Each option keeps the rules of W1: account-owned rules, run only in weddings the planner owns or edits, once per rule and subject, and never blocking the planner's or couple's own change.

| ID  | Option                                                                                                                                                                                         | Where the idea came from                        | Who sees the result      | Rough effort | Main risk                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------ | ------------ | ------------------------------------------------------------------------------- |
| A   | The three booked-vendor tasks become an editable default rule (wording, day offsets, on or off), and booking a lead can start a rule                                                           | W2 of the automations spec; CLD-051             | The planner              | 2 to 3 days  | Changes what existing planners get; needs a migration creating each default     |
| B   | Time-based triggers in the daily reminders job: "N days before the wedding", "a task is N days overdue", "RSVP deadline passed with guests unanswered"; action: add tasks or email me          | W3 of the spec                                  | The planner              | 3 to 4 days  | Midnight and DST boundaries in `APP_TIME_ZONE`; must stay safe to run twice     |
| C   | More event triggers for the same rules: an invoice paid in full, an installment overdue, a questionnaire answered, a proposal accepted                                                         | This audit, from what the app already records   | The planner              | 1 to 2 days  | Each trigger needs its own once-only key and tests                              |
| D   | A service package names a checklist template, so selling a package adds its tasks (the non-AI part of "tasks from the services a couple picks")                                                | REQ-003 (deferred); `models/packages.js`        | The planner              | 2 days       | Lifts part of a deferral, so it needs the owner's explicit yes                  |
| E   | Due dates relative to the task waited on ("10 days after Book venue is done")                                                                                                                  | Left out of CLD-072                             | Planner and couple       | 2 days       | Moving dates confuse reminders already sent                                     |
| F   | Accepting a vendor proposal marks the vendor's other proposals declined, and an ended availability hold becomes a reminder                                                                     | CLD-006 (open follow-up, already a task)        | Planner, couple, vendor  | 1 day        | A vendor sees "declined" without a message                                      |
| G   | A daily RSVP digest instead of one email per answer; reminders for invoices without an installment schedule                                                                                    | CLD-050, CLD-036 (open follow-ups)              | The planner              | 1 to 2 days  | Changes email volume; each person keeps the choice                              |
| H   | Customer-visible actions: email the couple or a vendor from a message template, acknowledge an inquiry automatically, send a questionnaire when a couple joins, assign a task to a team member | W4 of the spec; REQ-004 "onboarding automation" | Couples, vendors, guests | 1 to 2 weeks | Mail to people outside the account: needs a preview, a delay or approval, a cap |

Not proposed: AI-written rules or timelines (REQ-003 stays deferred on the advisor's advice), outside webhooks or Zapier-style connections, and rules that change money or delete data.

## 3. Suggested order

1. **ENG-001** (owner, no code): without it, B, G and H have nothing to send through.
2. **F and G**: already open follow-ups (CLD-006, CLD-050, CLD-036), small, and they only reduce manual work.
3. **A then C**: they widen W1 for the planner only, with the engine and tests that exist.
4. **B**: the first rules that run on a date rather than on a click.
5. **D and E**: useful, but D reopens part of REQ-003 and E changes dates people already rely on.
6. **H** last, once error and email-delivery monitoring (CLD-058, CLD-059) exist, because it emails people outside the account.

## 4. Decisions for the owner

- **O1:** which options to approve now (suggested: F, G, A and C as one band).
- **O2:** whether option D may lift that part of the REQ-003 deferral.
- **O3:** whether new automation options stay Professional and Agency only, like W1 (`PLAN_FEATURES.automations`).
