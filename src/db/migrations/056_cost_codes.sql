-- ============================================================
--  056: cost codes for time tracking (REQ-095)
--  cost_codes: a named service with its own hourly rate, owned by exactly one of a planner
--    (user_id, their personal codes) or a planning company (agency_id, written by its
--    administrator, picked by every planner in it). Names are unique per owner, any case.
--  time_entries gains the code picked when the time was logged, with a copy of its name and
--    rate: later edits or deleting the code never change what past time is worth. An entry
--    without a code keeps using the planner's hourly rate for the wedding (time_rates).
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS cost_codes (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID          REFERENCES users(id) ON DELETE CASCADE,
  agency_id   UUID          REFERENCES agencies(id) ON DELETE CASCADE,
  name        TEXT          NOT NULL,
  rate        NUMERIC(12,2) NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS cost_code_id UUID REFERENCES cost_codes(id) ON DELETE SET NULL;
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS cost_code_name TEXT;
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS rate NUMERIC(12,2);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cost_codes_one_owner') THEN
    ALTER TABLE cost_codes ADD CONSTRAINT cost_codes_one_owner CHECK (num_nonnulls(user_id, agency_id) = 1);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cost_codes_name_check') THEN
    -- COST_CODE_NAME_MAX in constants.js.
    ALTER TABLE cost_codes ADD CONSTRAINT cost_codes_name_check CHECK (char_length(name) BETWEEN 1 AND 80);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cost_codes_rate_check') THEN
    ALTER TABLE cost_codes ADD CONSTRAINT cost_codes_rate_check CHECK (rate >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'time_entries_rate_check') THEN
    ALTER TABLE time_entries ADD CONSTRAINT time_entries_rate_check CHECK (rate IS NULL OR rate >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'time_entries_code_copy_check') THEN
    -- The copy is taken with the code: name and rate are both there, or neither.
    ALTER TABLE time_entries ADD CONSTRAINT time_entries_code_copy_check
      CHECK ((cost_code_name IS NULL) = (rate IS NULL));
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS cost_codes_user_name ON cost_codes (user_id, lower(name)) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cost_codes_agency_name ON cost_codes (agency_id, lower(name)) WHERE agency_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS time_entries_cost_code_idx ON time_entries (cost_code_id);
