-- ============================================================
--  078: money change history (REQ-115)
--  One row per money figure someone changed in a wedding: what it was, what it became, who and
--  when, written in the same transaction as the change. Names are kept as they were, so the
--  history still reads right after a vendor is deleted or someone leaves.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS money_changes (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id  UUID          NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  user_id     UUID          REFERENCES users(id) ON DELETE SET NULL,
  actor_name  TEXT          NOT NULL,
  vendor_id   UUID          REFERENCES vendors(id) ON DELETE SET NULL,
  vendor_name TEXT,
  subject     TEXT          NOT NULL CHECK (subject IN ('budget_limit', 'category_plan', 'expense', 'contract', 'payment')),
  name        TEXT,
  field       TEXT          NOT NULL DEFAULT 'amount' CHECK (field IN ('amount', 'due_date', 'paid_on')),
  old_amount  NUMERIC(12,2),
  new_amount  NUMERIC(12,2),
  old_date    DATE,
  new_date    DATE,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT clock_timestamp()
);

-- The history pages on (created_at, id), newest first; a vendor's page reads only its own rows.
CREATE INDEX IF NOT EXISTS money_changes_wedding_page_idx ON money_changes (wedding_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS money_changes_vendor_idx ON money_changes (vendor_id, created_at DESC);
-- Looked up when an account is deleted (ON DELETE SET NULL).
CREATE INDEX IF NOT EXISTS money_changes_user_idx ON money_changes (user_id);
