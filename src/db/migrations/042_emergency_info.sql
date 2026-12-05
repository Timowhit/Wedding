-- ============================================================
--  042: emergency information for the event day
--  One row per wedding: the venue's day-of contact, the nearest hospital and free notes
--  (local emergency number, first-aid kit, who holds the keys). Shown on day-of mode and the
--  schedule, which are saved for offline; booked vendors' phones come from the vendors table.
--  Only adds a table. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS emergency_info (
  wedding_id        UUID        PRIMARY KEY REFERENCES weddings(id) ON DELETE CASCADE,
  venue_contact     TEXT,
  venue_phone       TEXT,
  venue_address     TEXT,
  hospital_name     TEXT,
  hospital_phone    TEXT,
  hospital_address  TEXT,
  notes             TEXT,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
