-- ============================================================
--  047: drop users.sidebar_collapsed
--  The side header stopped remembering whether it was minimized (it always starts minimized and
--  opens through a link, REQ-071), so nothing reads or writes this column since then. It held only
--  that true/false choice. Safe to run more than once.
-- ============================================================

ALTER TABLE users DROP COLUMN IF EXISTS sidebar_collapsed;
