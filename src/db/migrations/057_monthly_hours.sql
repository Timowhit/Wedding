-- ============================================================
--  057: the hours a planner can work a month (2026-12-09)
--  The business view's month drill-down compares logged and expected hours with this figure to
--  say whether the planner has room for more weddings. NULL = not set; the app then assumes
--  DEFAULT_MONTHLY_HOURS (src/constants.js) and says so on screen. 744 = every hour of a
--  31-day month. Private to the planner, like their time entries.
--  Idempotent: adding a column or constraint that exists does nothing.
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_hours INT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_monthly_hours_range') THEN
    ALTER TABLE users ADD CONSTRAINT users_monthly_hours_range CHECK (monthly_hours BETWEEN 1 AND 744);
  END IF;
END $$;
