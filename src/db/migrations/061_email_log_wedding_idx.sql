-- ============================================================
--  061: an index for a wedding's Sent emails page (CLD-050), which lists email_log by wedding.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE INDEX IF NOT EXISTS email_log_wedding_idx ON email_log (wedding_id, created_at DESC) WHERE wedding_id IS NOT NULL;
