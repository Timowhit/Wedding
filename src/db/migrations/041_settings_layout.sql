-- Each person's arrangement of the Settings page: section order and which cards sit in which
-- section (see SETTINGS_SECTIONS). '{}' is the default arrangement.
ALTER TABLE users ADD COLUMN IF NOT EXISTS settings_layout JSONB NOT NULL DEFAULT '{}';
