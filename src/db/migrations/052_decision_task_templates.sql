-- ============================================================
--  052: approval-triggered tasks (CLD-073, owner decision D3 of 2026-12-08)
--  In a planner wedding, the asking side can choose one of its checklist templates for a
--  decision: when the couple approves it, the template's tasks are added to the wedding, once.
--    on_approve_template_id  the chosen template; cleared if the template is deleted, so a
--                            deleted template never breaks an approval
--    on_approve_applied_at   when the tasks were added; set once, so reopening and approving
--                            again adds nothing
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE decisions
  ADD COLUMN IF NOT EXISTS on_approve_template_id UUID REFERENCES templates(id) ON DELETE SET NULL;
ALTER TABLE decisions
  ADD COLUMN IF NOT EXISTS on_approve_applied_at TIMESTAMPTZ;
