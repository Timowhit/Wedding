---
name: tester-triage
description: Use when processing tester or customer feedback for Forever Planner - bug reports, screenshots, usability notes or feature ideas - to preserve the evidence, reproduce it, classify it and turn it into QA findings and tasks in notes/ without treating suggestions as approved work.
argument-hint: '[the report, or where it is]'
---

# Tester triage

Input: $ARGUMENTS. Tester findings live in `notes/tester_findings.md` (`QA-` IDs); work lives in `notes/actions.md`; requests and decisions in `notes/notes.md`. A suggestion is never an approved requirement: only the owner approves new work.

## For each finding

1. **Preserve the original.** Quote the report verbatim in `notes/tester_findings.md` with the tester, date, build or URL, device, browser and any screenshot reference. Never paraphrase away details or delete earlier text; add notes under it.
2. **Check for duplicates.** Search `notes/tester_findings.md`, `notes/actions.md` and `notes/archive.notes.md` for the same symptom. Link rather than duplicate.
3. **Reproduce** on the current `main` (note the commit): follow the exact steps, at the tester's viewport, language, role and time zone where relevant. Prefer reproducing in an integration test; otherwise `npm run dev` on a disposable database. Record: reproduced / not reproduced (with what was tried) / could not test (why).
4. **Expected vs actual.** State both precisely, from the tester's view.
5. **Classify** as one of: Defect (behaviour contradicts a rule or the docs), Usability issue, Feature request, Preference, or Unverified observation. In the file's terms: Defect, Improvement or Enhancement.
6. **Severity and priority.** P0: tenant or privacy breach, data loss, payment error, event-day failure; P1: blocks an important workflow; P2: meaningful friction; P3: polish or low confidence. Note role and how often it happens.
7. **Affected systems** from [feature-impact-matrix.md](../../../docs/architecture/feature-impact-matrix.md), with the likely files.
8. **Recommend a path:** fix (with the regression test that should fail first), investigate (what to find out), or ask the owner (decision needed).
9. **Record it.** Confirmed defects and accepted improvements get a task in `notes/actions.md` citing the `QA-` ID. Feature requests and preferences go to `notes/notes.md` as proposals, not tasks, unless the owner approved them. Questions for the tester or owner are written down with who must answer.
10. **Keep open questions open.** Do not close a finding because it did not reproduce once; mark it Needs Verification with what is missing.

## Output

```
QA-NNN: title
Source: tester, date, environment          Reproduced: yes/no/not tested (commit)
Expected / Actual
Classification / Severity (P0–P3) / Affected systems
Recommendation and linked task(s)
Open questions (who answers)
```

End with a short table of all findings processed and where each was recorded.
