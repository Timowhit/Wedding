-- CLD-033: a planner connects their own Stripe account so couples can pay invoices online.
-- Only the account id and whether it can take payments are kept; Stripe holds everything else
-- (identity, bank details). NULL means not connected.
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_account_id TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_charges_enabled BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS users_stripe_account_idx ON users (stripe_account_id)
    WHERE stripe_account_id IS NOT NULL;
