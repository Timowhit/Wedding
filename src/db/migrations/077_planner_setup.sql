-- REQ-101: when a planner hid the setup list on their home page; NULL shows it until every step is done.
ALTER TABLE users ADD COLUMN IF NOT EXISTS setup_hidden_at TIMESTAMPTZ;
