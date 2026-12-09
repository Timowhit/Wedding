-- ============================================================
--  Company colours are the planner's own colours (REQ-092, 2026-12-09)
--  Settings had two colour choices for planners: their own palette (Appearance) and a brand
--  palette (Your business) that recoloured their clients' pages. The owner kept one: a planner's
--  company colours set only what that planner sees. A planner who had chosen a brand palette
--  keeps it as their own palette, so the colours they saw in their weddings do not change.
--  users.brand_palette is no longer read or written; it stays for one release so this can be
--  undone, and a later migration drops it (CLD-083).
--  Idempotent: once copied, the row no longer differs.
-- ============================================================

UPDATE users
SET theme_palette = brand_palette
WHERE account_type = 'planner'
  AND brand_palette IS NOT NULL
  AND theme_palette IS DISTINCT FROM brand_palette;
