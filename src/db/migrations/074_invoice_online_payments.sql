-- CLD-033: a payment a couple made online is recorded once per Stripe Checkout Session, whether
-- the Connect webhook or the couple's return from Checkout gets there first.
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS stripe_session_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS invoice_payments_stripe_session_idx ON invoice_payments (stripe_session_id)
    WHERE stripe_session_id IS NOT NULL;
