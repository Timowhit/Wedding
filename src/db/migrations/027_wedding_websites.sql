-- ============================================================
--  027: wedding websites
--  A wedding can have one public page at /w/<slug>: a headline, a welcome, where it is,
--  travel and hotel notes, and optionally the event-day schedule (times, titles and places
--  only). Nothing shows until it is published.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS wedding_sites (
  wedding_id     UUID        PRIMARY KEY REFERENCES weddings(id) ON DELETE CASCADE,
  slug           TEXT        NOT NULL,
  published      BOOLEAN     NOT NULL DEFAULT FALSE,
  headline       TEXT,
  welcome        TEXT,
  venue_name     TEXT,
  venue_address  TEXT,
  travel         TEXT,
  stay           TEXT,
  show_schedule  BOOLEAN     NOT NULL DEFAULT TRUE,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS wedding_sites_slug_key ON wedding_sites (slug);
