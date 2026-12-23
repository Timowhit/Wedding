-- ============================================================
--  068: daily RSVP summary (CLD-050). Each person chooses one email per RSVP answer ('each', the
--  default, so nobody's emails change) or one summary a day ('daily'). rsvp_digest_sent_at is
--  when the last summary went out, so the next one starts there and no answer is missed or sent
--  twice. Only adds things. Safe to run more than once.
-- ============================================================
ALTER TABLE users ADD COLUMN IF NOT EXISTS rsvp_email_mode TEXT NOT NULL DEFAULT 'each';
ALTER TABLE users ADD COLUMN IF NOT EXISTS rsvp_digest_sent_at TIMESTAMPTZ;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_rsvp_email_mode_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_rsvp_email_mode_check CHECK (rsvp_email_mode IN ('each', 'daily'));
  END IF;
END $$;
