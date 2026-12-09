-- ============================================================
--  053: automations (REQ-090, owner decision W-A of 2026-12-09)
--  A planner's own "when this happens, do that" rules, applied in every client wedding where
--  they are an owner or editor when the trigger fires.
--  automations: one trigger ('vendor_booked' or 'decision_approved'), an optional filter (a
--    vendor category, or text a decision's title contains) and one action: add the tasks of
--    one of the planner's checklist templates. Deleting the template deletes its rules.
--  automation_runs: what each rule did, per wedding and subject (the vendor or decision). A
--    rule runs once per subject: at most one 'done' run per (rule, wedding, subject). Failed
--    runs are kept for the planner to see and do not stop a later run.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS automations (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  trigger       TEXT        NOT NULL CHECK (trigger IN ('vendor_booked', 'decision_approved')),
  filter_value  TEXT        CHECK (filter_value IS NULL OR char_length(filter_value) BETWEEN 1 AND 120),
  template_id   UUID        NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  enabled       BOOLEAN     NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_automations_user ON automations(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_automations_template ON automations(template_id);

CREATE TABLE IF NOT EXISTS automation_runs (
  id             UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  automation_id  UUID        NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
  wedding_id     UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  subject_id     UUID        NOT NULL,
  status         TEXT        NOT NULL CHECK (status IN ('done', 'failed')),
  tasks_added    INTEGER     NOT NULL DEFAULT 0 CHECK (tasks_added >= 0),
  ran_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS automation_runs_once
  ON automation_runs(automation_id, wedding_id, subject_id) WHERE status = 'done';
CREATE INDEX IF NOT EXISTS idx_automation_runs_rule ON automation_runs(automation_id, ran_at DESC);
CREATE INDEX IF NOT EXISTS idx_automation_runs_wedding ON automation_runs(wedding_id);
