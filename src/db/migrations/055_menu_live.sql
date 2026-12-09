-- ============================================================
--  When a person's menu changes show (2026-12-09)
--  Settings > Menu saves itself as people change it. The first time a person moves a page to
--  another group, the page asks whether the menu should change straight away (the page redraws
--  after each save) or only when they next load a page. NULL = not asked yet; true = straight
--  away; false = after a reload. The person can change the answer on the same page.
--  Idempotent: adding a column that exists does nothing.
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS menu_live BOOLEAN;
