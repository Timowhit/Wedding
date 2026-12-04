-- The side header can be hidden (a thin rail) or shown; the choice follows the account to any device.
ALTER TABLE users ADD COLUMN IF NOT EXISTS sidebar_collapsed BOOLEAN NOT NULL DEFAULT false;
