-- ============================================================
--  035: public inquiry form
--  A planner can turn on a public form (its link carries users.inquiry_key). Turning it off
--  (inquiry_on) keeps the key, so the link they shared works again when they turn it back on.
--  Each inquiry becomes one of their leads, marked via_form. Also indexes leads.wedding_id,
--  so deleting a wedding (ON DELETE SET NULL) doesn't scan every lead.
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS inquiry_key TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS inquiry_on  BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS users_inquiry_key_idx ON users (inquiry_key) WHERE inquiry_key IS NOT NULL;

ALTER TABLE leads ADD COLUMN IF NOT EXISTS via_form BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS leads_wedding_idx ON leads (wedding_id) WHERE wedding_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS leads_form_daily_idx ON leads (user_id, created_at) WHERE via_form;
