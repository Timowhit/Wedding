-- A person's menu choices (hidden, renamed, moved, pinned pages and shortcuts), cleaned by
-- normaliseNavPrefs before use. Empty means the default menu.
ALTER TABLE users ADD COLUMN IF NOT EXISTS nav_prefs JSONB NOT NULL DEFAULT '{}'::jsonb;
