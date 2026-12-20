-- ============================================================
--  063: which optional questions a planner's inquiry form asks (CLD-026). Name and email are
--  always asked. Every planner starts with all of them, as the form was before.
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS inquiry_fields TEXT[] NOT NULL
    DEFAULT ARRAY['phone', 'wedding_date', 'guests', 'budget', 'message']::TEXT[];
