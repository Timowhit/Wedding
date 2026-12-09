-- ============================================================
--  058: each wedding's own time zone (CLD-082, 2026-12-09)
--  An IANA name such as 'Europe/Lisbon'. NULL = the app's zone (APP_TIME_ZONE), so every
--  wedding that exists today keeps the zone it already had and nothing shifts. The app checks
--  the name against the runtime's zone list before saving; the constraint only bounds its length.
--  Idempotent: adding a column or constraint that exists does nothing.
-- ============================================================

ALTER TABLE weddings ADD COLUMN IF NOT EXISTS time_zone TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'weddings_time_zone_length') THEN
    ALTER TABLE weddings ADD CONSTRAINT weddings_time_zone_length
      CHECK (time_zone IS NULL OR char_length(time_zone) BETWEEN 1 AND 64);
  END IF;
END $$;
