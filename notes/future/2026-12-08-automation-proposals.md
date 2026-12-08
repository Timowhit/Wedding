# Automation proposals: hand-off checks, task archiving, monitoring, deploys and dependencies

- **Status:** PROPOSED, partly approved; all four decisions in section 8 are answered. On 2026-12-08 the owner approved A5, A1's migration clash check, A2 (report only) and A4 as tasks CLD-075 to CLD-078 and ENG-010 in [actions.md](../actions.md); nothing is implemented yet. Everything else here stays unapproved. An item becomes work only when the owner approves it and it gets a task ID in [actions.md](../actions.md).
- **Date:** 2026-12-08, checked against `main` at commit `32ea023`.
- **Source:** the owner asked in the project thread on 2026-12-08 what more could be automated, and approved writing up the five ideas below.
- **Method:** read [CLAUDE.md](../../CLAUDE.md), [notes.md](../notes.md), [actions.md](../actions.md), [archive.notes.md](../archive.notes.md), [docs/architecture](../../docs/architecture/README.md) (especially [quality-gates.md](../../docs/architecture/quality-gates.md)), `.github/workflows/`, `.claude/settings.json`, `.claude/hooks/` and the access tests. No code was changed and no tests were run for this write-up.

## 1. What is already automated

So nothing below is built twice. Details and limits are in [quality-gates.md](../../docs/architecture/quality-gates.md); this is only the inventory.

| Area                     | What exists today                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI on every pull request | `.github/workflows/ci.yml`: lint (with the architecture rules), Prettier check, `check:migrations` against the base branch, the full test suite against a throwaway PostgreSQL 16, `npm audit --omit=dev --audit-level=high`                                                                                                          |
| Shipped migrations       | `scripts/check-migrations.js` in CI and `npm run check`; `tests/unit/migrations.test.js` (names, unique numbers on one branch); the Claude Code pre-edit hook refuses edits to a migration on `origin/main`                                                                                                                           |
| Role matrix and tenancy  | `tests/unit/route-access.test.js` (public-route list, `requireLogin` before `loadActiveWedding`, vendor refusal); `tests/integration/role-matrix.test.js` (every wedding route carries the documented rule, pinned non-editor rules, cross-planner sweep); `tests/integration/vendor-role.test.js`. CI runs all three with a database |
| Editing reminders        | `.claude/hooks/post-edit.js`: Prettier check of the edited file and one-line reminders for routes, translations, themes, the service worker, constants, money, layout and migrations                                                                                                                                                  |
| Pull request labels      | `.github/workflows/label.yml` with `.github/labeler.yml`                                                                                                                                                                                                                                                                              |
| New issues               | `.github/workflows/summary.yml` comments an AI summary                                                                                                                                                                                                                                                                                |
| Known vulnerabilities    | `npm audit` in CI fails on high-severity issues in production dependencies, but nothing proposes the upgrade                                                                                                                                                                                                                          |
| Already proposed         | CLD-055 (secret scanner, a check that named security and money tests still exist), CLD-043 (schema test that wedding foreign keys cascade), CLD-058 and CLD-059 (monitoring, see section 5)                                                                                                                                           |

Not automated anywhere: dependency upgrades, deploy checks, error or email alerting, and the consistency of the `notes/` records.

## 2. Summary

| #   | Proposal                                                   | Expected value                                                         | Rough effort                      | Main risk                                                | Depends on                 |
| --- | ---------------------------------------------------------- | ---------------------------------------------------------------------- | --------------------------------- | -------------------------------------------------------- | -------------------------- |
| A1  | PR hand-off checks (narrowed to the gaps that remain)      | Catches migration-number clashes between parallel branches; tidier PRs | Small (half a day to a day)       | Noise if the records check fails builds instead of warns | Nothing                    |
| A2  | Report ticked and inconsistent tasks in `notes/actions.md` | Ticked owner tasks reach the archive; no stale or contradictory lines  | Small (half a day)                | Archiving without evidence if made fully automatic       | Owner decision on the mode |
| A3  | Error and email monitoring                                 | Owner hears about failures before customers do                         | Already scoped in CLD-058, 059    | See those tasks                                          | ENG-001, an owner account  |
| A4  | Pre-deploy check and post-deploy smoke test                | A bad configuration or a failed migration stops the deploy             | Small to medium (one to two days) | A strict check blocks a deploy for an optional setting   | Owner's Render settings    |
| A5  | Automated dependency update pull requests (Dependabot)     | Security fixes arrive as ready, tested PRs instead of a red CI         | Very small (one config file)      | PR noise; a breaking minor update merged without reading | Owner turns on Dependabot  |

Suggested order: A5 and A1 first (cheap, no owner setup beyond a toggle), then A2, then A4 together with CLD-058 (both need the owner's Render settings), since a deploy check and error alerts share the same "tell the owner" channel.

## 3. A1. Pull request hand-off checks

**Problem.** The two checks the idea named, role-matrix coverage and shipped migrations, already run on every pull request (section 1), so a new check for them would duplicate work. Two real gaps remain:

1. **Migration numbers clash between open branches.** `migrations.test.js` only sees one branch, and quality-gates.md lists the limit "a migration shipped from another branch is not known". This project now runs several Claude threads in parallel, each on its own branch; two of them can both add `048_*.sql`. Each passes CI alone, and the second merge leaves two migrations with one number. `migrations.test.js` then fails on `main`, after the fact.
2. **Hand-off records are checked only by review.** CLAUDE.md requires a pull request that finishes a task to move it to the archive in the same change, a lasting change to a system to update its architecture document, and review follow-ups to become `CLD-` tasks. Nothing checks this, so it depends on each thread remembering.

**Proposal.**

- **Migration clash check (fails the build).** A small script, run in CI on pull requests, that lists the migration files the branch adds and compares their numbers with `main` and with the migrations added by other open pull requests (read through the GitHub API with the workflow's read-only token). A clash with `main` fails; a clash with another open PR fails with both PR numbers, so the later one renumbers before merge.
- **Records hints (never fails the build).** A job that writes to the pull request's job summary, for example: "This PR names CLD-061 in its title but CLD-061 is still open in actions.md"; "`src/routes/index.js` changed but no file under `docs/architecture/` did, is that intended?"; "a new migration but `docs/architecture/database-and-migrations.md` unchanged". It only reports; the author decides.

**Expected value.** Prevents a broken `main` from parallel threads, the one migration failure mode that has no guard today. Keeps the records consistent without the owner having to check.

**Rough effort.** Small: one script and one CI step for the clash check, one more for the hints, unit tests for the parsing (like `scripts/check-migrations.js` and its test). No application code.

**Risks.** The hints become noise if they fail builds, so they stay advisory. The clash check needs the GitHub API from CI; with no token or a rate limit it must say so and pass, not fail every PR. A fork PR has no token, which is acceptable for a single-owner repository.

**Depends on.** Nothing. Its rule would be added to [quality-gates.md](../../docs/architecture/quality-gates.md) in the same pull request that builds it.

## 4. A2. Ticked tasks in `notes/actions.md`

**Problem.** The owner marks owner tasks done by ticking `[x]` in actions.md, and Claude later moves them to the archive by hand ("ticked by the owner in `actions.md`; archived by Claude", for example the 2026-12-07 records in archive.notes.md). Between those steps the tracker is wrong, and contradictions slip in: today ENG-006 is ticked `[x]` but still says "Status: Not Started". Nothing checks either case.

**Proposal.** Two steps, the second optional:

1. **A records check (report only).** A unit test or `npm run check:notes` script that reads `notes/actions.md` and `notes/archive.notes.md` and reports: ticked items still in actions.md; a tick that contradicts its Status; an ID in both actions.md and the archive; an ID used twice (CLAUDE.md: "never reuse one"); a task that names an ID nobody defines. It runs in CI as a warning, and Claude threads see it at the start of work.
2. **Archiving stays a Claude pull request, never a bot push.** When the check finds a ticked owner task, the next Claude thread (or a scheduled weekly Claude run, if the owner wants one) moves it to the archive in a notes-only PR, with the owner's tick as the evidence and the date it was ticked from `git log`, as the archive's format requires. The owner reviews that PR like any other.

Not proposed: a GitHub Action that rewrites actions.md and commits to `main` on its own. It would push to `main` without review, could archive a box ticked by mistake (as ENG-006 may be), and could not write the verification evidence the archive requires. CLAUDE.md also says never to mark an owner's task done for them.

**Expected value.** The tracker stays true; the owner's ticks reach the archive within a week instead of whenever someone notices; ID reuse and contradictions are caught on the PR that introduces them.

**Rough effort.** Small: a Markdown line parser and its unit test (half a day). The scheduled run, if wanted, is one Claude scheduled task, no repository change.

**Risks.** A parser over hand-written Markdown is brittle; keep it to the line format the legend defines and let it warn, not fail, while the format settles. A scheduled run uses Claude time weekly even when nothing changed (it should stop at "nothing ticked").

**Depends on.** Owner decision A (2026-12-08): **report only**. No weekly archiving run; Claude archives ticked tasks in a reviewed PR when a thread finds them. Revisit if ticks still wait more than a week.

## 5. A3. Error and email monitoring

Already accepted and tracked: **CLD-058** (error monitoring, including failed background jobs such as `npm run reminders`) and **CLD-059** (bounced and failed emails, repeated SMTP failures). The owner wants both before launch (decision of 2026-12-07 in [notes.md](../notes.md)). Their scope, privacy limits and dependency rules are in [actions.md](../actions.md); they are not restated here.

What this proposal adds, only as input to those tasks:

- **One alert channel for everything automated.** CLD-058, CLD-059 and A4 below all need to "tell the owner". Choosing the channel once (email to the owner, or the hosted service's own alerts) keeps them from each inventing one.
- **Order.** CLD-059 is only useful once mail is sent in production, which depends on ENG-001 (SMTP settings and the reminder Cron Job). CLD-058 does not depend on it.

## 6. A4. Pre-deploy check and post-deploy smoke test

**Problem.** Deploys happen on Render, whose settings are not in the repository. What the app needs at start is checked only when the app boots (`SESSION_SECRET` length and `APP_URL` in `src/app.js`; database reachable in `server.js`), and migrations run through `npm run migrate`, which the README calls "safe to run on every deploy" but nothing in the repository says whether Render runs it. Optional integrations fail gracefully by design, which also means a missing SMTP or Stripe setting in production is silent. The README's "Manual Verification Checklist" is for UI changes, not releases. There is no health route to probe after a deploy.

**Proposal.**

1. **`npm run predeploy` (a script, read-only except migrations).** Run as Render's pre-deploy command, so a failure stops the release before traffic moves. It checks required settings with the same rules the app uses (`SESSION_SECRET`, `APP_URL`, `DB_URL`), that the database answers, then runs the pending migrations and prints which ones ran. It **reports**, without failing, what is off in production: SMTP, Stripe keys or webhook secret, `LEGAL_*` (ENG-007), Google, Spotify, Unsplash. It never prints a value, only whether it is set.
2. **A post-deploy smoke test.** A GitHub Actions job (on Render's deploy webhook, or on a schedule) that requests a few public pages of the live site (`/`, `/robots.txt`, `/sitemap.xml`, the sign-in page) and fails if any is not 200 or the CSP header is missing. No sign-in, no data, no writes.
3. **A short release checklist** in `docs/architecture/` linking the owner tasks that block a public launch (ENG-007 legal, ENG-008 backups, ENG-001 email), so "ready to launch" is one list instead of reading actions.md.

**Expected value.** A missing secret or a failing migration stops a deploy instead of taking the site down; the owner learns that email or billing is off in production on the deploy log, not from a customer.

**Rough effort.** Small to medium: the script and its unit tests (one day), the smoke job (half a day), the checklist (an hour). Sharing the setting rules with `src/app.js` instead of copying them would mean moving them into a small shared module, an application-code change that the building task would justify in its impact assessment.

**Risks.** A check that fails on an optional setting would block deploys; only required settings fail. Render's pre-deploy command is, to our understanding, only on paid instance types; on a free instance the script can run at the start of the build instead, which cannot stop a bad migration as cleanly. A smoke test against the live site must never sign in or write. Running migrations in pre-deploy changes where they run today, so the owner confirms the current setting first.

**Depends on.** The owner's Render plan and current deploy settings (whether `npm run migrate` already runs, and where). A health route would make the smoke test simpler but is an application change, left to the building task.

## 7. A5. Automated dependency update pull requests

**Problem.** CI runs `npm audit` and fails on a high-severity vulnerability in a production dependency, but nothing proposes the fix: the first sign is an unrelated pull request turning red. Routine updates (Express, `pg`, `multer`, `nodemailer`, ESLint) happen only when someone remembers, and `git log` has no dependency-update commits at all. The GitHub Actions in the workflows (`actions/checkout@v4`, `actions/setup-node@v4`, `actions/labeler@v5`, `actions/ai-inference@v1`) are also never updated.

**Proposal.** Turn on GitHub's Dependabot with a `.github/dependabot.yml`:

- **npm**, weekly, with minor and patch updates **grouped** into one pull request and majors one at a time, a short cooldown so a version has been public a few days before it is proposed, and a limit of a few open PRs.
- **github-actions**, monthly, grouped.
- **Security updates** turned on separately in the repository settings, so a vulnerability fix is proposed at once, outside the weekly schedule.

Every Dependabot PR runs the existing CI, including the full test suite against PostgreSQL, so the owner merges only green PRs. No new package is added to the project: Dependabot is GitHub's own service and needs no secret. `package-lock.json` is written by Dependabot through npm, which is consistent with the hook rule that it is never edited by hand.

**Expected value.** Security fixes arrive as tested, one-click pull requests; dependencies stay close to current, so a forced major upgrade later is smaller.

**Rough effort.** Very small: one configuration file, one line in quality-gates.md, and the owner turning on Dependabot alerts and security updates in the repository settings.

**Risks.** PR noise, kept down by grouping, the weekly schedule and the open-PR limit. A minor update that changes behaviour (for example in Express 5 or `pg`) could pass tests the suite does not cover; read release notes for anything touching sessions, uploads or email before merging. The labeler and CI workflows run on Dependabot PRs with a read-only token, which they already handle.

**Depends on.** The owner enabling Dependabot alerts and security updates for the repository (a repository setting, so an owner task).

## 8. Open owner decisions

| ID  | Question                                                                                    | Options                                                                     | Suggested                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | Ticked tasks (A2): report only, or report plus a weekly Claude run that opens archiving PRs | Report only; report plus weekly run                                         | **Decided 2026-12-08 by the owner: report only**                                                                                                                                                    |
| B   | Which of A1, A2, A4 and A5 to approve, and in what order                                    | Any subset                                                                  | **Decided 2026-12-08 by the owner: A5 (CLD-075, ENG-010) and A1's migration clash check (CLD-076) first, A2 next (CLD-077), A4 with CLD-058 (CLD-078). A1's advisory hand-off hints stay PROPOSED** |
| C   | Deploy settings (A4): does Render run `npm run migrate` today, and on which instance type   | Owner checks the Render dashboard                                           | **Decided 2026-12-08 by the owner: no, migrations are run by hand. A4 (CLD-078) will run them automatically before each release; the instance type is still to confirm**                            |
| D   | One alert channel for automated warnings (A3, A4)                                           | Email to the owner; the monitoring service chosen in CLD-058; GitHub issues | **Decided 2026-12-08 by the owner: chosen as part of CLD-058, and CLD-059 and CLD-078 reuse it**                                                                                                    |

Once approved, each item becomes one `CLD-` task in [actions.md](../actions.md) (with an `ENG-` task for any repository or Render setting the owner must change), and this file stays as the record of why.
