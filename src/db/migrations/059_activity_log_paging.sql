-- ============================================================
--  059: activity log paging and user lookups (CLD-011, 2026-12-20)
--  The log pages on (created_at, id), so two entries with the same timestamp are never dropped
--  between pages; this index serves that order. user_id is looked up when an account is deleted
--  (ON DELETE SET NULL), which scanned the whole table without an index.
--  Idempotent: creating an index that exists does nothing.
-- ============================================================

CREATE INDEX IF NOT EXISTS activity_log_wedding_page_idx ON activity_log (wedding_id, created_at DESC, id DESC);
DROP INDEX IF EXISTS activity_log_wedding_idx;
CREATE INDEX IF NOT EXISTS activity_log_user_idx ON activity_log (user_id);
