-- ============================================================
--  031: ticking schedule items off on the day
--  Day-of mode (/schedule/day) records when each item was done. Null means not done yet;
--  an editor can clear every tick after a rehearsal.
--  Only adds a column. Safe to run more than once.
-- ============================================================

ALTER TABLE schedule_items ADD COLUMN IF NOT EXISTS done_at TIMESTAMPTZ;
