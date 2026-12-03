-- ============================================================
--  030: when an appointment last changed
--  Calendar files (.ics) carry a SEQUENCE and LAST-MODIFIED from it, so a phone that already
--  has the appointment takes an edit instead of keeping the old time.
--  Only adds a column. Safe to run more than once.
-- ============================================================

ALTER TABLE appointments ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
