# Project notes: requests, plans and decisions

Context and planning for Forever Planner, a wedding-planning app for planners and couples. This file owns **why** and **what next**; it does not track status. Task status lives only in [actions.md](actions.md) (reference a task by ID), QA findings in [tester_findings.md](tester_findings.md), and finished work in [archive.notes.md](archive.notes.md).

Most of the planning below comes from an AI advisor's review of the product (the owner pasted it into the original `notes.txt` and `tester_findings.txt`). It is advice, not a commitment: only items with a task ID are accepted work. Statuses were checked against the code on 2026-12-05.

## 1. Active project requests

Requests the owner has made or accepted that are not finished. Each one is tracked as a task.

| Request                                                                   | Task                                   |
| ------------------------------------------------------------------------- | -------------------------------------- |
| Floor plan export or print; check the layout on larger venues             | REQ-001 (P2)                           |
| Email integration (Gmail, Outlook) tied to the right wedding              | REQ-002 (P2)                           |
| Signup page copy: button text, what the 40% discount applies to, no card  | REQ-006                                |
| Two-way Google and Outlook calendar sync                                  | CLD-022, CLD-023 (P1)                  |
| Day-of ticks: keep the tap time                                           | CLD-053 (P2)                           |
| Delete your own account and change your account email                     | CLD-029, CLD-030                       |
| Before launch: data export, error monitoring, email-delivery monitoring   | CLD-060, CLD-058, CLD-059              |
| Invoices: planner-controlled void and delete, paid-plan feature           | CLD-056                                |
| Signup button: founding wording until spots are full                      | REQ-006                                |
| Email log kept 12 months                                                  | CLD-057                                |
| Agency plan features: several planner accounts, team workload             | CLD-018                                |
| Invoice extras: online card payment, email, taxes, discounts, currencies  | CLD-033, CLD-034, CLD-035              |
| Homepage: walkthrough video, spreadsheet comparison                       | SHR-004, CLD-032                       |
| Move to the owner's own domain                                            | SHR-001                                |
| Review follow-ups from every merged pull request (small fixes and polish) | CLD-001 to CLD-017, CLD-021 to CLD-045 |

## 2. Upcoming projects

Not started and not approved for building unless a task says otherwise. The advisor's roadmap, in its order, with what is already built.

The owner's six-phase development action plan (2026-12-08) and the proposed business level are audited against the code in [future/2026-12-08-roadmap-feature-audit.md](future/2026-12-08-roadmap-feature-audit.md) (PROPOSED, nothing approved). Its open owner decisions are D1 to D5 in that file's section 9.

1. **Phase 1, monetization (Critical).** Stripe subscriptions, pricing tiers and entitlements, billing dashboard, subscription lifecycle: built (REQ-064). Organization-level security audit: done 2026-12-07 (CLD-046, archived; no leak found).
2. **Phase 2, business operations (High).** Lead management, inquiry forms, proposals and quotes, invoicing and payment tracking, calendar integration: built, except two-way calendar sync (CLD-022, CLD-023) and the invoice extras (CLD-033 to CLD-035).
3. **Phase 3, planner productivity (High).** Reusable wedding templates and the mobile event-day experience are built (REQ-029, REQ-034, REQ-056). Open: automated task generation (REQ-003; the booked-vendor tasks and default template part is built, REQ-077), email integration (REQ-002), advanced vendor coordination (no task: the vendor comparison, proposals and availability that exist may already cover it; the owner decides).
4. **Phase 4, competitive advantages.** AI-assisted timelines and tasks, vendor communication automation, advanced reporting, agency tools: REQ-003, REQ-004, CLD-018. The advisor said not to prioritize AI features yet: "You have enough functionality to start validating whether customers will pay."
5. **Phase 5, growth.** Referral program, planner directory, onboarding automation, testimonials, SEO and content marketing: REQ-004.

The advisor's differentiator list, for reference (no task unless named): AI-assisted wedding timelines (REQ-003); automatic task generation from the wedding date and services (REQ-003); a vendor coordination dashboard; automated deadline reminders (built, REQ-039); reusable wedding templates (built); centralized communication (REQ-002); a multiple-wedding dashboard (built, REQ-013); planner-branded client portals (a brand palette was built in REQ-025 and retired by the owner on 2026-12-09, REQ-092; SHR-003 closed, nothing more needed); a mobile wedding-day mode (built, REQ-056); automated budget tracking (built, REQ-022).

The owner's 2026-12-08 question about automating more of the project (pull request hand-off checks, ticked tasks in actions.md, deploy checks, dependency update pull requests) is answered in [future/2026-12-08-automation-proposals.md](future/2026-12-08-automation-proposals.md) (PROPOSED, nothing approved). Error and email monitoring stay CLD-058 and CLD-059.

The owner's 2026-12-08 music requests (search while typing, configurable sections, a player-only song list, signing in to play, a link that creates the playlist in order) are scoped in [future/2026-12-08-music-playlists.md](future/2026-12-08-music-playlists.md) (PROPOSED, partly approved). The owner chose Spotify with no in-app sign-in on 2026-12-08; tasks REQ-085 to REQ-088.

The owner's 2026-12-08 question about expanding beyond weddings (one core platform with industry editions such as corporate events, trade shows, interior design and construction coordination) is written up in [future/2026-12-08-multi-industry-platform.md](future/2026-12-08-multi-industry-platform.md) (PROPOSED, no start date; its suggested trigger and owner decisions M1 to M5 are in section 8).

The owner's 2026-12-08 request for "an automation section to make your own workflows" is scoped in [future/2026-12-09-planner-automations.md](future/2026-12-09-planner-automations.md) (the owner approved its first version for Professional and Agency on 2026-12-09, decision W-A; built as REQ-090, archived; later versions W2 to W4 stay proposed): a smallest first version with two triggers and one action, and how it sits next to approval-triggered tasks (CLD-073) and the booked-vendor tasks (CLD-051).

The Agency plan's team features (CLD-018: a planning company with several planner accounts, client weddings shared between them, and team workload with the administrator's totals from decision D2) are planned in [future/2026-12-08-agency-teams.md](future/2026-12-08-agency-teams.md) (approved 2026-12-08 with 5 planners per company; built in three releases under CLD-018).

## 3. Program-level status

As of 2026-12-05 (commit `7a7ae6f`). Full records are in the archive.

- **Built and merged (PRs #9 to #60):** couple planning tools (checklist, guests, RSVP links, seating, venue layout, budget and what-if, schedule, day-of mode, gifts, hotels, website, DJ page); planner tools (several weddings, calendar and feed, leads, inquiry form, time tracking, templates, library, invoices, vendor proposals and comparison); collaboration (owner, editor, client, viewer, vendor roles; activity log); money (Stripe plans with a 14-day trial and founding discounts); search engine readiness; customizable side menu and foldable settings; four languages (English, Spanish, French, Portuguese).
- **Not verifiable from the repository (owner side):** whether the SMTP settings and reminder cron job are live (ENG-001), whether Stripe is configured in production, whether backups are on (ENG-008), the legal text review (ENG-007), and the real-phone check (ENG-006). The PDF and calendar-file checks passed (ENG-002, ENG-005, archived).
- **Test status:** the automated suites (`npm run check`) were not run by the audit that rewrote these files, because dependencies were not installed. Do not read any "verified" in these documents as "tests passed".
- **Open QA:** one defect not reproduced (QA-001); the P0 role audit (QA-003) was resolved on 2026-12-07; see [tester_findings.md](tester_findings.md).

### SaaS readiness (the advisor's checklist, status from the code)

| Requirement                              | Importance | Status                                                                                                                                                                          |
| ---------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Secure organization-level data isolation | Critical   | Scoped queries by design (see [authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md)); cross-planner sweep test over every route: CLD-046 (archived) |
| Role-based access control                | Critical   | Built (`ROLE_RANK`); the role matrix is checked against every route by a test: CLD-046 (archived)                                                                               |
| Subscription lifecycle management        | Critical   | Built (Checkout, webhook, read-only after lapse, trial-ending and failed-payment emails)                                                                                        |
| Payment webhook verification             | Critical   | Built (`/billing/webhook` with raw body signature check, see [billing-and-entitlements.md](../docs/architecture/billing-and-entitlements.md)); idempotence leftover: CLD-021    |
| Database backups and recovery            | Critical   | Runbook and read-only restore check built (CLD-068, archived); plan and drill: ENG-008                                                                                          |
| Account deletion and data export         | High       | Deletion: CLD-029. Data export: CLD-060 (wanted before launch)                                                                                                                  |
| Audit logs for important changes         | High       | Built per wedding (REQ-059); coverage gaps: CLD-011                                                                                                                             |
| Email delivery reliability               | High       | Sending exists once SMTP is set (ENG-001); bounce and delivery monitoring: CLD-059                                                                                              |
| Error monitoring and logging             | High       | No monitoring service in `package.json`; only `console` logging. Monitoring: CLD-058                                                                                            |
| Privacy policy and terms of service      | High       | Built as drafts; launch details: ENG-007, CLD-031                                                                                                                               |
| Rate limiting and abuse prevention       | High       | Built (`express-rate-limit`, inquiry trap field and limits); follow-ups in CLD-027                                                                                              |
| Mobile responsiveness                    | High       | Built; real-phone testing: ENG-006                                                                                                                                              |

## 4. Important decisions

Still shape future work. Most recent first within each group.

### Product and pricing

- **2026-12-09, owner decision (project chat, REQ-092):** one colour choice per person. Settings keeps light and dark mode and, for planners, "Company colours", which set only the planner's own colours and never recolour their clients' pages or the whole wedding; the separate brand palette under "Your business" is gone (it reverses the brand part of REQ-025). The landing page no longer says clients see the planner's brand colours. Open: whether a wedding's own colours (Wedding colours, "use in the app") should keep overriding everyone's colours, question 10 below.
- **2026-12-08, owner decision (roadmap audit, D1):** the business view (CLD-071) is a Professional and Agency feature, gated like leads.
- **2026-12-08, owner decision (roadmap audit, D3):** when a couple approves a decision, the checklist template the planner chose for it is added to the wedding once (approval-triggered tasks, prompt 8.6 in [future/2026-12-08-roadmap-feature-audit.md](future/2026-12-08-roadmap-feature-audit.md)). This lifts only that part of the REQ-003 deferral; AI and vendor communication automation stay deferred.
- **2026-12-08, owner decision (roadmap audit, D2):** once agencies exist (CLD-018), an agency administrator sees each planner's revenue, pipeline and hours as totals only; individual leads and time entries stay private to the planner, and the app tells planners what their administrator can see.
- **2026-12-08, owner decision (Agency plan, PR #89 card):** build the Agency-only features now (CLD-018) rather than keep Agency as a coming-soon tier, change its price or name, or hide it. The Agency price stays $79 a month. Plan: [future/2026-12-08-agency-teams.md](future/2026-12-08-agency-teams.md).
- **2026-12-08, owner decision (Agency plan card):** the Agency team plan is approved as written; one Agency subscription covers up to 5 planners, the administrator included (`AGENCY_SEATS`), with no Stripe change.
- **2026-12-08, owner decision (roadmap audit, D5):** add a progress timeline to the client portal: a milestone strip on the couple's wedding home (vendors booked, decisions done, payments, final details). This supersedes SHR-003's "nothing more needed" for this one feature.
- **2026-12-07, owner decisions (project thread):** the trial stays 14 days (SHR-005); the signup button reads "Claim my founding membership" while founding spots are left and switches to the standard wording once they are full (REQ-006); the planner decides whether assistants may void or delete invoices, and invoices become a Professional and Agency feature, like leads (CLD-056); a day-of tick keeps the time it was tapped and the screen says so (CLD-053); data export, error monitoring and email-delivery monitoring are wanted before launch (CLD-060, CLD-058, CLD-059); the client portal needs nothing more (SHR-003 closed); no Google Cloud project exists yet (SHR-006).
- **2026-12-07, email log retention and defaults (Claude's decision, the owner delegated it):** `email_log` rows are deleted after 12 months (CLD-057). Reason: the log holds only an address, the kind of email and when; a year covers an invoice's life through a typical booking and support questions, and nothing needs it longer. Event emails (new inquiry, RSVP, answered decision) stay on by default, because a planner who misses an inquiry loses business, and each person can turn them off in Settings > Email notifications.
- **Plans (built):** Solo, Professional, Agency. Entry prices in USD: 19, 39 and 79 a month; yearly is ten months (190, 390, 790). The advisor said these are "suggested introductory prices, not established market rates" and to test willingness to pay before finalizing. (`PLAN_PRICES_USD`, `PLAN_FEATURES`.)
  - **Free (couples):** one personal wedding, guest list and RSVP, budget and timeline, couple collaboration, basic wedding website.
  - **Solo planner:** multiple active weddings, all core planning features, client collaboration, vendor management, basic reporting, standard templates.
  - **Professional (the advisor's recommended starting target):** everything in Solo, more team members, advanced automation, CRM and lead pipeline, advanced templates, calendar integrations, advanced reports.
  - **Agency (planning companies):** everything in Professional, multiple planner accounts, advanced permissions, team workload management, custom branding, centralized business reporting. Only some of these exist; see CLD-018.
- **Founding-member discount (built, as the advisor restructured it):** planners 1 to 20 get 40%, 21 to 50 get 30%, 51 to 100 get 20%, for life. It applies to future price increases, and stays on the account if the planner cancels and comes back. Applied as Stripe coupons at checkout. (`FOUNDING_TIERS`.)
- **Billing model:** 14-day trial with Professional access, then planner features turn read-only; couple features keep working; wedding data is never deleted on expiry. Subscription state is written only from Stripe, never from a form. ([billing-and-entitlements.md](../docs/architecture/billing-and-entitlements.md).)
- **Two separate payment systems:** planners pay Forever Planner (Stripe Billing, built); planners collecting from their clients is invoicing (built, tracking only). Stripe Connect for taking card payments between couples and planners is to be evaluated (CLD-033).
- **My defaults:** where the owner did not answer a question, Claude chose defaults and said so: appointments, vendor availability and proposals, reminder choices (PR #25). The owner can still change them.
- **Vendors see real seating table names** on the venue layout (the owner's call, PR #26; REQ-047).
- **Vendors are refused everywhere by default** and only reach the pages on the `team` route chain, each limited to their own vendor ([authorization-and-tenancy.md](../docs/architecture/authorization-and-tenancy.md) "Vendors").

### Positioning and marketing

- Recommended positioning: "The wedding management platform built for planners. Manage every wedding, coordinate every vendor, and keep every couple on the same page."
- Three differentiators: one professional workspace (every client, wedding, task, vendor and budget in one dashboard); better couple collaboration (approvals, communication, guest lists, shared decisions); confident event execution (timelines, vendor arrivals, contingency plans, day-of coordination).
- The planner-to-couple invitation system (link, role choice, couple acceptance) should be central to marketing: it brings clients into the planner's own workspace. The templates, library, questionnaires and saved schedules are a repeatable business workflow ("onboard a new couple without rebuilding everything").
- Homepage messages the advisor suggested testing: manage every wedding from one dashboard; stop chasing couples for approvals; keep vendors, budgets and timelines synchronized; walk into wedding day knowing exactly what is happening; give every couple a professional planning experience. Three additions: a walkthrough video (SHR-004), a spreadsheets-versus-Forever-Planner comparison (CLD-032) and a pricing or founding-member section (built).
- Offline event-day mode is a meaningful differentiator because venues have poor cellular reception. Prioritize reliability over more features there.
- Consider annual billing: two months free, more predictable revenue (built as the yearly price).
- Mobile first: prioritize mobile usability over a native iOS or Android app initially.

### Engineering decisions

- The rules for every change are in [CLAUDE.md](../CLAUDE.md) and how each system works in [docs/architecture](../docs/architecture/README.md). Notable ones: server-rendered Express 5 with EJS and PostgreSQL; roles compared through `ROLE_RANK`; money only from `src/models/payments.js`; search engines told through `noindex` and `X-Robots-Tag`, not `robots.txt`.
- Multi-tenancy must be enforced in the database queries and server authorization, never only by hiding things in the interface (the advisor's one explicit warning). Checked by `tests/integration/role-matrix.test.js` (CLD-046, archived).
- A completed pull request updates these documents in the same change (see CLAUDE.md "Where things are recorded").
- 2026-12-05, documentation layout (CLD-054): `CLAUDE.md` stays at the repository root, because Claude Code loads only a root `CLAUDE.md` when a session starts (inside `notes/` it was read only when a file in `notes/` was opened). It holds the rules for every change; how each system works lives in `docs/architecture/`, workflows in `.claude/skills/`, and automated checks are listed in `docs/architecture/quality-gates.md`. Owner-only work stays as `ENG-`/`SHR-` tasks in [actions.md](actions.md) rather than a separate `ACTIONS.md`.
- Subscription implementation checklist from the advisor (all built unless a task says otherwise): store subscription status in the database; verify webhook signatures; make webhook processing idempotent (leftover: CLD-021); never rely on the frontend to decide whether an account is paid; support upgrades, downgrades, cancellation and failed payments; provide a billing management page (`/billing`, `/billing/portal`); handle expiry without deleting wedding data.
- Signup page review (the advisor): what works is the clear split between planners and couples, a visible founding offer, an optional business name, explained password rules, a sign-in link and a separate couple path. Its four improvements are tracked in REQ-006 (button text, explain the 40% discount, "No credit card required") and built in REQ-076 (Terms and Privacy link, a truthful dynamic founding count).
- Intended lead pipeline (built, REQ-062): New inquiry (website submissions), Consultation (scheduled meetings), Proposal sent (services and pricing), Contract pending (awaiting signature), Booked wedding (converted, creating the wedding project from the lead so nothing is re-entered).
- Invoicing needs listed by the advisor: service packages and pricing, deposits, installment schedules, outstanding balances, automatic payment reminders, receipts, payment history, refund and cancellation tracking. All built except automatic reminders for invoices without a schedule (CLD-036) and online card payment (CLD-033).
- Reusable wedding template idea (built, REQ-029 and REQ-034): about 150 standard tasks, vendor categories, a 12-month timeline, budget categories, client questionnaires, wedding-day schedules and default email reminders, chosen when a wedding is created. The advisor called it a major retention feature.
- Calendar and email integration idea: Google Calendar, Outlook Calendar, Gmail and Outlook, so planners do not keep a second calendar; email synchronization would tie client conversations to the right wedding (REQ-002).

## 5. Planning and dependencies

- **Own domain (SHR-001)** gates per-language addresses and `hreflang` (CLD-042); search work beyond what is built is deferred until then.
- **Google Cloud project and consent screen (SHR-006)** gates two-way Google sync (CLD-022), which gates Outlook sync (CLD-023, same design).
- **Owner decisions** gate SHR-005 (founding program terms).
- **Owner manual checks** (ENG-006) can send new defects back as QA findings. ENG-002 and ENG-005 passed on 2026-12-07.
- **Agency plan features (CLD-018)** should be designed with the planner-account and shared-client-wedding model before more Agency pricing claims are made on the landing page.
- **Event-day work order (the advisor's P1):** CLD-047 (time correctness) first, then CLD-015 (offline ticks, archived 2026-12-05), then REQ-005.

The advisor's development priorities, with where each stands:

| Priority | Item                                   | Status and task                                |
| -------- | -------------------------------------- | ---------------------------------------------- |
| P0       | Verify timeline time calculations      | In progress: CLD-047, QA-001                   |
| P0       | Test organization and role permissions | Done: CLD-046, QA-003 (archived 2026-12-07)    |
| P0       | Subscription and billing               | Built: REQ-064                                 |
| P1       | Lead and inquiry CRM                   | Built: REQ-062, REQ-063                        |
| P1       | Client proposals and invoices          | Built: REQ-036, REQ-067                        |
| P1       | Google Calendar integration            | One-way built (REQ-065); two-way open: CLD-022 |
| P1       | Offline event-day improvements         | Built: REQ-056, CLD-015, CLD-052, REQ-005      |
| P2       | Email integration                      | Not started: REQ-002                           |
| P2       | Floor plan exports                     | Not started: REQ-001                           |
| P2       | Advanced automation                    | Deferred: REQ-003                              |

## 6. Outstanding questions and follow-ups

1. **QA-001:** which browser or phone showed 7:00 to 9:00 as 12:00 AM to 9:00 PM, and was the time typed or picked? In Chrome a time typed without AM or PM stays empty and the form will not send.
2. **Founding program terms:** the trial stays 14 days (decided 2026-12-07); the advisor's other program terms (onboarding session, feedback channel, priority requests) are still open (SHR-005).
3. **Data export:** answered 2026-12-07: yes, before launch (CLD-060).
4. **Error monitoring and email delivery monitoring:** answered 2026-12-07: yes, before launch (CLD-058, CLD-059).
5. **Pricing:** test willingness to pay before finalizing the three plan prices.
6. **Client portal:** answered 2026-12-07: nothing is missing (SHR-003 archived).
7. **Invoices as a paid feature:** answered 2026-12-07: Professional and Agency (CLD-056).
8. **Accuracy of the advisor's feature-gap table:** its "Not confirmed" rows (leads, proposals, invoicing, email integrations, templates, files, mobile) predate the builds; see the retired snapshot in the archive. The rating "Reporting and analytics: Implemented" was the owner's report, and the planner and calendar pages are the only reporting found in this audit; whether more is expected is not stated.
9. **Founding program, launch and legal:** who reviews the Terms and Privacy text, and when (ENG-007).
10. **Wedding colours in the app (REQ-092):** the Wedding colours page can still switch a wedding's own colours on for everyone in it, planner included, which overrides company colours there. Keep it, or limit it (for example to the couple's own view, or remove it)? Asked 2026-12-09.

## 7. Source conflicts found during the audit

- The side-header note says the hide choice "is kept on the account"; the later minimized-menu note says nothing is saved and `users.sidebar_collapsed` is unread. The later note is correct (the route is gone). See CLD-039.
- The old `notes.txt` headings "Partly done" and "Not started" held mostly finished items; every item was re-checked, and only the client portal remained partial (SHR-003).
- `notes.txt` and `ACTIONS.md` both listed the manual PDF check; they are merged as ENG-002.
