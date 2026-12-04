-- ============================================================
--  036: calendar events and calendar sync
--  calendar_events: a person's own events (a bridal fair, a supplier lunch), added from the
--  calendar and seen only by them. Events for a wedding are appointments, as before.
--  users.calendar_token: the secret in their calendar feed's link (Google, Apple, Outlook
--  subscribe to it). calendar_sync_on turns the feed off without changing the link.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS calendar_events (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       TEXT        NOT NULL,
  starts_on   DATE        NOT NULL,
  starts_at   TIME,
  ends_at     TIME,
  location    TEXT,
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT calendar_events_times_check CHECK (ends_at IS NULL OR (starts_at IS NOT NULL AND ends_at >= starts_at))
);
CREATE INDEX IF NOT EXISTS calendar_events_user_date_idx ON calendar_events (user_id, starts_on);

ALTER TABLE users ADD COLUMN IF NOT EXISTS calendar_token   TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS calendar_sync_on BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS users_calendar_token_idx ON users (calendar_token) WHERE calendar_token IS NOT NULL;
