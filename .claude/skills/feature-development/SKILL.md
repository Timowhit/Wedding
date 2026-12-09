---
name: feature-development
description: Use when implementing a new Forever Planner feature or substantial enhancement end to end, including route, data, UI, tests and project records.
argument-hint: '[task ID or short description]'
---

# Feature development

Task: $ARGUMENTS. Follow `CLAUDE.md`; this skill is the execution sequence, not a second copy of repository rules.

## 1. Orient and scope

- Inspect `git status --short` and relevant diffs; preserve existing user changes.
- Find the request/task in `notes/actions.md` or `notes/notes.md`. Create an ID only when required by the repository workflow; preserve existing IDs and approval state.
- Trace the closest comparable feature through route → controller → validator → model/service → view → tests.
- Identify affected systems with `docs/architecture/feature-impact-matrix.md`; read only the architecture documents for those systems.
- Define role-specific behavior, acceptance criteria, non-goals and risks. Ask the owner only for decisions affecting pricing, permissions, retention, legal terms, external costs or other material product choices.

## 2. Implement the smallest complete change

Use established layers and patterns. Keep SQL in models, validation pure, queries owner-scoped, writes transactional where needed, and UI progressively enhanced. Add a new numbered migration when required; never edit a shipped migration. Reuse existing helpers, partials and integrations. Avoid unrelated refactors and new dependencies.

## 3. Verify by impact

- Add or update tests for acceptance criteria and confirmed regressions.
- Test relevant role boundaries, cross-wedding access, invalid/boundary input, duplicate submissions and integration failures according to risk.
- For UI, check responsive layout, keyboard/focus, JS-disabled behavior and all four locales where affected.
- Run targeted tests while iterating, then `npm run check`. Integration tests require a verified disposable `TEST_DB_URL`; never use production/shared data or live external effects.
- Review the final diff and report tests not run with the reason.

## 4. Update records

Update only canonical records affected by the change. Update relevant architecture docs when system behavior/invariants change. Follow `CLAUDE.md` for task completion, archive and owner-only action rules. Do not duplicate task status in notes.

## 5. Report

```
Result: user-visible outcome.
Implementation: key files; schema/config/API impact.
Verification: exact commands and PASS / FAIL / BLOCKED / NOT RUN.
Records: tasks, QA findings and architecture docs updated.
Remaining: risks, blockers and owner-only actions.
```
