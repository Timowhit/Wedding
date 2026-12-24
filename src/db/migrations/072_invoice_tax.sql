-- CLD-035: a planner's named tax rates (their library), and the rate each invoice line was
-- charged at. The line keeps its own copy of the name and rate, so editing or deleting a rate
-- never changes an invoice. Existing lines have no tax, so no total changes.
CREATE TABLE IF NOT EXISTS tax_rates (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT          NOT NULL,
  rate        NUMERIC(6,3)  NOT NULL CHECK (rate > 0 AND rate <= 100),
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS tax_rates_user_name_idx ON tax_rates (user_id, LOWER(name));

ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS tax_name TEXT;
ALTER TABLE invoice_lines ADD COLUMN IF NOT EXISTS tax_rate NUMERIC(6,3);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoice_lines_tax_check') THEN
        ALTER TABLE invoice_lines ADD CONSTRAINT invoice_lines_tax_check CHECK (
            (tax_name IS NULL AND tax_rate IS NULL)
            OR (tax_name IS NOT NULL AND tax_rate > 0 AND tax_rate <= 100)
        );
    END IF;
END $$;
