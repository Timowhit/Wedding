-- CLD-033: a refund the planner makes in their Stripe dashboard is recorded on the invoice once per
-- Stripe refund. It is matched to the online payment it returns through that payment's
-- PaymentIntent, which the Checkout Session names.
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS stripe_payment_intent TEXT;
ALTER TABLE invoice_payments ADD COLUMN IF NOT EXISTS stripe_refund_id TEXT;
CREATE INDEX IF NOT EXISTS invoice_payments_stripe_intent_idx ON invoice_payments (stripe_payment_intent)
    WHERE stripe_payment_intent IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS invoice_payments_stripe_refund_idx ON invoice_payments (stripe_refund_id)
    WHERE stripe_refund_id IS NOT NULL;
