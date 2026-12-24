-- CLD-035 (owner decision X1, 2026-12-22): each planner sets a default invoice currency, and a new
-- invoice copies it. Existing invoices and planners stay in US dollars, so no total changes.
ALTER TABLE users ADD COLUMN IF NOT EXISTS invoice_currency TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_invoice_currency_check') THEN
        ALTER TABLE users ADD CONSTRAINT users_invoice_currency_check CHECK (invoice_currency ~ '^[A-Z]{3}$');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'invoices_currency_check') THEN
        ALTER TABLE invoices ADD CONSTRAINT invoices_currency_check CHECK (currency ~ '^[A-Z]{3}$');
    END IF;
END $$;
