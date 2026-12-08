-- ============================================================
--  046: appointments and calendar events that end after midnight
--  An end time earlier than the start now means the next day (a rehearsal dinner from 10 PM
--  to 12:30 AM), as on the event-day schedule. The app limits that to 12 hours after the
--  start; the database keeps only the rule that an end time needs a start time.
--  Only loosens two checks; no data changes. Safe to run more than once.
-- ============================================================

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_times_check;
ALTER TABLE appointments ADD CONSTRAINT appointments_times_check
  CHECK (ends_at IS NULL OR starts_at IS NOT NULL);

ALTER TABLE calendar_events DROP CONSTRAINT IF EXISTS calendar_events_times_check;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_times_check
  CHECK (ends_at IS NULL OR starts_at IS NOT NULL);
