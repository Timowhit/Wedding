-- ============================================================
--  032: planner time tracking
--  Hours a planner works on a client wedding, private to that planner, and an optional
--  hourly rate per wedding (on their membership) to turn the hours into an amount to bill.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS time_entries (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id  UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  worked_on   DATE        NOT NULL,
  minutes     INT         NOT NULL CHECK (minutes > 0 AND minutes <= 1440),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS time_entries_user_idx ON time_entries (user_id, worked_on DESC);

ALTER TABLE wedding_members ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(10,2) CHECK (hourly_rate >= 0);
