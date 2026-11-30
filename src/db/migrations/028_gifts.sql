-- ============================================================
--  028: gifts and thank-you notes
--  Who gave what (a guest, or someone named who isn't on the list), when it arrived, and the
--  day the thank-you note went out. No amounts: money stays with contracts and payments.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS gifts (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id   UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  guest_id     UUID        REFERENCES guests(id) ON DELETE SET NULL,
  from_name    TEXT,
  description  TEXT        NOT NULL,
  received_on  DATE,
  thanked_on   DATE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS gifts_wedding_idx ON gifts (wedding_id);
