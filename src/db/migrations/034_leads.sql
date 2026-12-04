-- ============================================================
--  034: planner leads
--  A planner's sales pipeline: couples who asked about the planner's services, from first
--  inquiry to booked (or lost). Private to the planner (user_id). Booking a lead creates a
--  client wedding and keeps its id here; deleting the lead never deletes that wedding.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS leads (
  id            UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT          NOT NULL,
  email         TEXT,
  phone         TEXT,
  wedding_date  DATE,
  guests        INT           CHECK (guests > 0),
  budget        NUMERIC(12,2) CHECK (budget >= 0),
  source        TEXT,
  notes         TEXT,
  stage         TEXT          NOT NULL DEFAULT 'inquiry'
                CHECK (stage IN ('inquiry', 'consultation', 'proposal', 'contract', 'booked', 'lost')),
  follow_up_on  DATE,
  wedding_id    UUID          REFERENCES weddings(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS leads_user_idx ON leads (user_id, stage);
