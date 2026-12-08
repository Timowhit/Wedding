-- ============================================================
--  050: menu group icons and the remembered side header
--  nav_icons: small pictures a person uploads to use as menu group icons (Settings > Menu).
--  They belong to that person's account only (user_id), like the rest of their menu choices;
--  which group shows which icon is in users.nav_prefs `icons`. Lists never select `data`.
--  users.sidebar_open: whether the side header is shown or minimized, kept on the account so it
--  follows the person to the next page and device. It starts minimized, as before.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS nav_icons (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT        NOT NULL,
  content_type  TEXT        NOT NULL,
  size          INTEGER     NOT NULL,
  data          BYTEA       NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS nav_icons_user_idx ON nav_icons (user_id, created_at);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'nav_icons_size_check') THEN
    -- 1 byte to 100 KB, the limit the app checks (NAV_ICON_MAX_BYTES).
    ALTER TABLE nav_icons ADD CONSTRAINT nav_icons_size_check CHECK (size > 0 AND size <= 102400);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'nav_icons_type_check') THEN
    -- Pictures only, never SVG or anything else a browser could run.
    ALTER TABLE nav_icons ADD CONSTRAINT nav_icons_type_check
      CHECK (content_type IN ('image/png', 'image/jpeg', 'image/gif', 'image/webp'));
  END IF;
END $$;

ALTER TABLE users ADD COLUMN IF NOT EXISTS sidebar_open BOOLEAN NOT NULL DEFAULT false;
