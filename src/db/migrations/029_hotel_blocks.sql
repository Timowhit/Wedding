-- ============================================================
--  029: hotel room blocks
--  Rooms a wedding holds at a hotel: address, how many, the booking code and link, the date
--  guests must book by, and which guests stay there. Booking deadlines join the calendar and
--  the reminder email as a new kind, 'hotels', switched on for everyone who had every kind on.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS hotel_blocks (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id    UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  name          TEXT        NOT NULL,
  address       TEXT,
  rooms         INT         CHECK (rooms >= 0),
  booking_code  TEXT,
  booking_url   TEXT,
  book_by       DATE,
  notes         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hotel_blocks_wedding_idx ON hotel_blocks (wedding_id);

ALTER TABLE guests ADD COLUMN IF NOT EXISTS hotel_block_id UUID REFERENCES hotel_blocks(id) ON DELETE SET NULL;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_reminder_kinds_check;
ALTER TABLE users ADD CONSTRAINT users_reminder_kinds_check
  CHECK (reminder_kinds <@ ARRAY['payments', 'tasks', 'decisions', 'appointments', 'hotels']::text[]);
ALTER TABLE users ALTER COLUMN reminder_kinds
  SET DEFAULT ARRAY['payments', 'tasks', 'decisions', 'appointments', 'hotels']::text[];
-- People who kept every kind on get the new one too; anyone who chose fewer keeps their choice.
UPDATE users SET reminder_kinds = reminder_kinds || ARRAY['hotels']::text[]
 WHERE array_ndims(reminder_kinds) = 1
   AND reminder_kinds @> ARRAY['payments', 'tasks', 'decisions', 'appointments']::text[]
   AND NOT reminder_kinds @> ARRAY['hotels']::text[];
