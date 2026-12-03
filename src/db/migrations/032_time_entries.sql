-- ============================================================
--  032: planner time tracking
--  Hours a planner works on a client wedding, private to that planner, and an optional
--  hourly rate per wedding to turn the hours into an amount to bill. Both are the planner's own:
--  they stay (read-only for new time) after the planner leaves the wedding, to bill for work done.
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
CREATE INDEX IF NOT EXISTS time_entries_wedding_idx ON time_entries (wedding_id);

CREATE TABLE IF NOT EXISTS time_rates (
  user_id     UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wedding_id  UUID          NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  rate        NUMERIC(12,2) CHECK (rate >= 0),
  PRIMARY KEY (user_id, wedding_id)
);
