-- ============================================================
--  Three colour palettes (2026-12-08)
--  Rose, Sage and Navy stay (with new colours); Champagne and Slate are retired. Saved choices
--  move to the closest remaining palette (RETIRED_PALETTES in src/constants.js), so nobody's
--  colours fall back to the default. Custom colours (theme_colors) are untouched.
--  Idempotent: once rewritten, nothing matches again.
-- ============================================================

UPDATE users SET theme_palette = 'rose' WHERE theme_palette = 'champagne';
UPDATE users SET theme_palette = 'navy' WHERE theme_palette = 'slate';
UPDATE users SET brand_palette = 'rose' WHERE brand_palette = 'champagne';
UPDATE users SET brand_palette = 'navy' WHERE brand_palette = 'slate';
