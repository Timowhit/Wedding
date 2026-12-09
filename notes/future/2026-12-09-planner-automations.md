# Automations: a page where planners make their own "when this happens, do that" rules

- **Status:** PROPOSED, first version approved. On 2026-12-09 the owner chose decision W-A (a): build W1 now for Professional and Agency. W1 (sections 2 to 6 and 8) is task REQ-090 in [actions.md](../actions.md); nothing is built yet. W2 to W4 (section 7) stay unapproved, and the rest of REQ-003 stays Deferred.
- **Date:** 2026-12-09, checked against `main` at commit `0836d05` (CLD-073 merged).
- **Source:** the owner's improvement list in the project chat on 2026-12-08, last item: "create an automation section to make your own workflows", followed by "All is for wedding" (the item is about the wedding app, not about automating this repository, which is [2026-12-08-automation-proposals.md](2026-12-08-automation-proposals.md)).
- **Method:** read the roadmap audit ([2026-12-08-roadmap-feature-audit.md](2026-12-08-roadmap-feature-audit.md) 4.3, 8.6, D3), the CLD-073 and REQ-077 records in [archive.notes.md](../archive.notes.md), CLD-051 and REQ-003 in [actions.md](../actions.md), `PLAN_FEATURES` in `src/constants.js`, `src/services/notifications.js`, `scripts/send-reminders.js` and the decisions and vendors tables. No code was changed and no tests were run for this write-up.

## 1. The user problem

A planner repeats the same follow-up work for every client: when the photographer is booked, add "send shot list" and "confirm second shooter"; when the couple approves the venue, add the venue tasks. Today the app does some of this, but every rule is fixed in code or tied to one record:

| What runs today                                    | How it is set                                               | Limit                                                                                |
| -------------------------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Booked-vendor tasks (REQ-077)                      | Always the same three tasks for every vendor, in code       | Cannot be turned off, reworded or varied by vendor category (open follow-up CLD-051) |
| Approval-triggered tasks (CLD-073)                 | The planner picks a checklist template on **each** decision | Must be chosen again on every decision in every wedding                              |
| Default wedding template (REQ-077)                 | One template per planner, used when a lead is booked        | One template for every kind of wedding                                               |
| Reminder digest (REQ-039) and decision/RSVP emails | Per-person email choices                                    | Fixed content; nothing a planner can add                                             |

The workaround is to remember: apply a template by hand, or pick it on each decision. The gap is a rule the planner writes **once** that applies in **all** their client weddings.

**Success measure:** planners with at least one active automation, and how many tasks automations add per month (both readable from the run history in section 4). If few planners make a rule after the first release, stop at the first version.

## 2. Smallest first version (W1)

One new page, **Automations**, in the Planner menu group, listing the planner's own rules. A rule is exactly **one trigger, one optional filter and one action**. No chains, no conditions beyond the filter, no AI.

| Part    | W1 choices                                                                                                                                                                                                 |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trigger | **A vendor is booked** (the status becomes Booked, the same moment REQ-077 uses) or **a decision is approved** (the moment CLD-073 uses)                                                                   |
| Filter  | Vendor booked: optionally one vendor category (`VENDOR_CATEGORIES`). Decision approved: optionally "title contains" text, since decisions have no category                                                 |
| Action  | **Add the tasks of one of my checklist templates**, dated from the wedding day by the template's own offsets, through `applyChecklistTemplate` (texts already present are skipped, "waits for" links kept) |
| Scope   | Every client wedding where the rule's owner is an owner or editor when the trigger fires; a couple's own wedding is never touched                                                                          |
| Control | Name, on/off switch, edit, delete; a short run history per rule ("Added 4 tasks to Ana & Leo, 3 Dec")                                                                                                      |

Example rules a planner could make on day one: "When a Photographer is booked, add 'Photography tasks'"; "When a decision with 'venue' in its title is approved, add 'Venue follow-up'".

Why these two triggers: both moments already exist, run inside a transaction and have tests (REQ-077, CLD-073), so W1 adds a rule table and a lookup, not a new event system. Why only one action: adding tasks is internal, editable and undoable by deleting the tasks; every other action (emails, status changes) is customer-visible or harder to undo (section 6).

**Not in W1:** time-based triggers, emails, chaining, rules shared across a planning company, couples making rules, changes to the three built-in booked-vendor tasks.

## 3. How it fits with what exists

- **Approval-triggered tasks (CLD-073) stay as they are.** The per-decision choice is the "just this once" option; an automation is the "every time" option. When both apply to one approval, both run in the same transaction; duplicates are avoided because `applyChecklistTemplate` skips texts already on the checklist. The decision page's note ("Tasks of … added on approval") gains a line naming any automation that ran.
- **Booked-vendor tasks (REQ-077) stay built in for W1.** In W2 the three standard tasks become a default rule each planner can edit or turn off, which closes most of CLD-051 (turn off, change wording and offsets). Doing that in W1 would change existing behaviour for every planner at once, so it waits for the owner's go-ahead on W2.
- **Once only.** Each run is recorded in `automation_runs` with a unique key on (rule, wedding, subject: the vendor or decision id). Rebooking a vendor or reopening and approving a decision again adds nothing, matching CLD-073's `on_approve_applied_at`.
- **REQ-003 stays Deferred** for everything else (tasks from selected services, AI timelines, vendor communication automation). W1 lifts only "workflow rules a planner can edit" from roadmap audit 4.3.

## 4. Data and code (outline for the build task, not a design commitment)

- Migration: `automations (id, user_id, name, trigger, filter_value, template_id, enabled, created_at, updated_at)`, `trigger` checked against a fixed list, `template_id` referencing `templates` with `ON DELETE CASCADE` (a rule without its template has nothing to do; the planner is told on the templates page before deleting a template that rules use). `automation_runs (id, automation_id, wedding_id, subject_id, status, tasks_added, error_key, ran_at)`, unique on (automation_id, wedding_id, subject_id), `ON DELETE CASCADE` from both the rule and the wedding.
- `models/automations.js` (all SQL, scoped by `user_id`), `validators/automations.js` (trigger from the fixed list, category from `VENDOR_CATEGORIES`, template one of the planner's own), `controllers/automations.js`, routes on the `planner` chain plus `requireFeature` (section 5), views with `partials/csrf-field`, all strings in the four language files.
- One function, `runAutomations(client, { trigger, wedding, subject })`, called from the existing vendor-booked and decision-approved paths with the transaction's client. It finds the enabled rules of the wedding's owners and editors for that trigger (the same people CLD-073's `findAskerTemplate` searches), applies each inside a savepoint (section 6) and records the run.
- Docs: [integrations-and-notifications.md](../../docs/architecture/integrations-and-notifications.md) (where the triggers fire), [authorization-and-tenancy.md](../../docs/architecture/authorization-and-tenancy.md) (account-owned rules acting on wedding-owned data), [billing-and-entitlements.md](../../docs/architecture/billing-and-entitlements.md) (the feature flag), the feature impact matrix.

## 5. Permissions

- **Rules are account-owned** (`user_id` of the planner), like templates. Every read and write is scoped by the signed-in planner; a rule id from a URL is looked up through its owner.
- **A rule acts only where its owner may edit.** At the moment the trigger fires, the rule's owner must be an owner or editor of that wedding (`ROLE_RANK`), checked in the same query that finds the rules. A planner removed from a wedding stops affecting it at once. Viewers, clients, couples and vendors never see the page, and their actions trigger the planner's rules only as they already trigger CLD-073 (the couple approving a decision).
- **Templates:** a rule can only name one of its owner's own checklist templates; the validator refuses any other id and the model looks it up through `user_id` again when the rule runs.
- **Plan:** Professional and Agency (owner decision W-A, 2026-12-09), matching the recorded plan description that puts "advanced automation" in Professional: a `PLAN_FEATURES.automations = ['professional', 'agency']` flag gated like leads. On a lapsed or read-only plan rules stop running (and the page is read-only), the same as other gated features; they resume when the plan does, without backfilling missed events.
- **Agency (CLD-018):** each planner's rules stay their own in W1; a company-wide rule set is a later idea.
- **Tests** go in `tests/integration/role-matrix.test.js` (`PARAM_TABLES` for `:id` routes) plus cross-planner ids, a vendor, a lapsed plan and a removed editor.

## 6. Failure behaviour

- **A broken rule never blocks the planner's or couple's own change.** Unlike CLD-073 (where a failure rolls back the approval, because the planner chose that template for that decision), an automation is a background extra: each rule runs inside a savepoint. If it fails, its savepoint is rolled back, the run is recorded as failed with an error key, the vendor still becomes Booked or the decision approved, and the flash says "Saved. One automation could not run; see Automations." The failure is logged with ids only (no guest or payment data) and reaches CLD-058's alert channel once that exists.
- **Template deleted:** the rule goes with it (cascade) and the templates page warns first; a template that empties is not an error, the run records 0 tasks.
- **No wedding date:** tasks are added undated, as `applyChecklistTemplate` already does (tested in CLD-073).
- **Wedding over:** no tasks are added after the wedding day, matching REQ-077.
- **Many rules on one event:** capped (for example 20 enabled rules per planner, a named constant) so one booking cannot add hundreds of tasks; the cap is shown on the page.
- **Duplicate or stale submissions:** the unique run key makes a second run a no-op inside the database, not a pre-check.
- **Offline:** the page is not cached by the service worker; tasks added by a rule appear in the cached day-of view only after its next refresh, as other checklist changes do today.

## 7. Later versions (each needs its own approval)

| Version | Adds                                                                                                                                                          | Risk                                                                                                           | Rough effort |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------ |
| W2      | The three booked-vendor tasks become an editable default rule (closes CLD-051); trigger "a lead is booked" replaces the single default template               | Changes behaviour for existing planners; needs a migration that creates the default rule for each one          | 2 to 3 days  |
| W3      | Time-based triggers run by the daily `npm run reminders` job in `APP_TIME_ZONE` ("30 days before the wedding", "a task is 3 days overdue"); action "email me" | Date boundaries (midnight, DST); must stay idempotent when the job runs twice                                  | 3 to 4 days  |
| W4      | Customer-visible actions: email the couple or a vendor from a message template, assign a task to a team member                                                | Sends mail to people outside the account; needs preview, an approval step or delay, unsubscribe and a send cap | 1 to 2 weeks |

Not proposed at any stage: AI-generated rules, outside webhooks or Zapier-style connections, rules that change money (payments, invoices) or delete data.

## 8. Effort, risk and what W1 touches

- **Effort:** W1 about 4 to 5 days including tests, four languages, docs and a browser check: migration and model (1 day), page and validator (1 to 1.5 days), hooking the two triggers with savepoints (1 day), tests and docs (1 to 1.5 days).
- **Systems touched** ([feature impact matrix](../../docs/architecture/feature-impact-matrix.md)): authorization (account-owned rule acting on wedding data), schema (two tables), billing and entitlements (new feature flag), notifications and jobs (none in W1), navigation and preferences (new menu page, so a default shortcut per REQ-089), localization (four languages), reports (run history only).
- **Must stay the same:** CLD-073's per-decision template and its once-only mark; the three booked-vendor tasks; reminder digests; checklist totals and overdue counts.
- **Main risks:** a rule adding tasks to a wedding the planner no longer manages (covered by the role check at run time); task floods (cap, once-only key); a confusing overlap with CLD-073 (shown on the decision page).

## 9. Decision for the owner

- **W-A.** Lift part of the deferral and build W1 now, and on which plans?
  - (a) Build W1 now for Professional and Agency, like leads (recommended: matches the recorded plan description and gives Professional a clear extra).
  - (b) Build W1 now for every planner plan.
  - (c) Keep it deferred until there are paying customers, as the advisor suggested for automation; revisit with REQ-003.
  - **Decided 2026-12-09 by the owner: (a), build W1 now for Professional and Agency** (`PLAN_FEATURES.automations = ['professional', 'agency']`).
