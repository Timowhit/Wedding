-- ============================================================
--  026: guest RSVP links
--  Each guest can get a private link (an unguessable token) to answer for themselves: coming
--  or not, meal, diet, needs, and their plus-one's name. A wedding can close answers on a date.
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE guests   ADD COLUMN IF NOT EXISTS rsvp_token       TEXT;
ALTER TABLE guests   ADD COLUMN IF NOT EXISTS rsvp_answered_at TIMESTAMPTZ;
ALTER TABLE weddings ADD COLUMN IF NOT EXISTS rsvp_closes_on   DATE;

CREATE UNIQUE INDEX IF NOT EXISTS guests_rsvp_token_key ON guests (rsvp_token);
