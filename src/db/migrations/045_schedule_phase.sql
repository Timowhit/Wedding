-- ============================================================
--  045: setup and teardown on the event-day schedule
--  Each schedule item belongs to one part of the day: setup (before guests arrive), the event
--  itself, or teardown. Day-of mode lists them in that order, so the same tick, offline queue
--  and saved copy serve the setup and teardown checklists. Existing items are the event.
--  The guest website shows the event part only.
--  Adds one column with a default. Safe to run more than once.
-- ============================================================

ALTER TABLE schedule_items ADD COLUMN IF NOT EXISTS phase TEXT NOT NULL DEFAULT 'event'
  CHECK (phase IN ('setup', 'event', 'teardown'));
