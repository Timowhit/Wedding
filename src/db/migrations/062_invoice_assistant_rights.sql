-- ============================================================
--  062: a planner setting for whether their assistants (editors on the planner's weddings) may
--  void and delete invoices (CLD-056, owner decision 2026-12-07). On by default, so assistants
--  keep what they could do before the setting existed.
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS assistants_void_invoices boolean NOT NULL DEFAULT true;
