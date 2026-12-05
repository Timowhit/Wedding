-- =============================================================================
--  042: one log for every email the app sends (services/email.js sendLoggedEmail)
--  * one row per message: what kind, who it went to, and whether it was sent
--  * dedupe_key makes a notice go out once even if the event that caused it repeats
--    (a retried webhook, two runs of the daily job); NULL means no such rule
--  * no subject or body is kept: they can hold guest names and amounts
--  * rows go with the recipient's account and with the wedding they were about
--  * users.notify_kinds: which event emails a person wants (NOTIFY_KINDS in constants.js)
-- =============================================================================

CREATE TABLE IF NOT EXISTS email_log (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind        TEXT NOT NULL,
    user_id     UUID REFERENCES users(id) ON DELETE CASCADE,
    wedding_id  UUID REFERENCES weddings(id) ON DELETE CASCADE,
    ref_id      UUID,
    to_email    TEXT NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending',
    error       TEXT,
    dedupe_key  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    sent_at     TIMESTAMPTZ
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_log_status_check') THEN
    ALTER TABLE email_log ADD CONSTRAINT email_log_status_check
      CHECK (status IN ('pending', 'sent', 'failed'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'email_log_dedupe_key') THEN
    ALTER TABLE email_log ADD CONSTRAINT email_log_dedupe_key UNIQUE (dedupe_key);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS email_log_user_idx ON email_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS email_log_ref_idx ON email_log (ref_id, created_at DESC) WHERE ref_id IS NOT NULL;

ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_kinds TEXT[] NOT NULL
    DEFAULT ARRAY['inquiries', 'rsvps', 'decisions']::text[];
