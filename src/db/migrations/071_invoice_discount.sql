-- CLD-035: one discount per invoice, an amount or a percentage of the subtotal, taken off before
-- any tax. Existing invoices have none, so no total changes.
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_kind TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount_value NUMERIC(12,2);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_discount_check') THEN
        ALTER TABLE invoices ADD CONSTRAINT invoices_discount_check CHECK (
            (discount_kind IS NULL AND discount_value IS NULL)
            OR (discount_kind = 'amount' AND discount_value > 0)
            OR (discount_kind = 'percent' AND discount_value > 0 AND discount_value <= 100)
        );
    END IF;
END $$;
