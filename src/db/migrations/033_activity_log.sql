-- ============================================================
--  033: activity log
--  One row per change made to a wedding (who, what, when): the success message the person saw,
--  stored as its i18n key and values so each reader sees it in their own language. The name is
--  kept as it was, so the log still reads right after someone leaves or renames themselves.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS activity_log (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id  UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  user_id     UUID        REFERENCES users(id) ON DELETE SET NULL,
  actor_name  TEXT        NOT NULL,
  key         TEXT        NOT NULL,
  vars        JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS activity_log_wedding_idx ON activity_log (wedding_id, created_at DESC);
