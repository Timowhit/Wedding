-- =============================================================================
--  037: planner billing (Stripe)
--  * a 14-day trial for planners, then a subscription (plan + monthly/yearly)
--  * the subscription as Stripe last reported it; Stripe stays the source of truth
--  * webhook events seen, so a retried delivery is applied once
--  * new founding numbers stop at 100 (tiers 40/30/20%); each planner's discount is stored
--    when the number is claimed, and numbers given before the tiers keep the 40% promised then
-- =============================================================================

ALTER TABLE users ADD COLUMN IF NOT EXISTS trial_ends_at        TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_customer_id   TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_id      TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_status  TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS plan                 TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS billing_interval     TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS current_period_end   TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS cancel_at_period_end BOOLEAN NOT NULL DEFAULT false;
-- The founding discount promised when the number was claimed (utils/billing.js foundingDiscountPct).
ALTER TABLE users ADD COLUMN IF NOT EXISTS founding_pct         SMALLINT;
UPDATE users SET founding_pct = 40 WHERE founding_number IS NOT NULL AND founding_pct IS NULL;
-- When Stripe made the event last applied (event.created), so late, older events are skipped.
ALTER TABLE users ADD COLUMN IF NOT EXISTS billing_synced_at    TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_plan_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_plan_check CHECK (plan IN ('solo', 'professional', 'agency'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_billing_interval_check') THEN
    ALTER TABLE users ADD CONSTRAINT users_billing_interval_check CHECK (billing_interval IN ('month', 'year'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_stripe_customer_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_stripe_customer_key UNIQUE (stripe_customer_id);
  END IF;
END $$;

-- Planners from before billing start their trial now, not on their sign-up day.
UPDATE users SET trial_ends_at = now() + interval '14 days'
 WHERE account_type = 'planner' AND trial_ends_at IS NULL;

CREATE TABLE IF NOT EXISTS stripe_events (
    id          TEXT PRIMARY KEY,
    type        TEXT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Every way an account becomes a planner (email or Google sign-up, "I'm a planner" in Settings)
-- starts the trial once. 14 days = TRIAL_DAYS in constants.js; keep the two the same.
CREATE OR REPLACE FUNCTION start_planner_trial() RETURNS trigger AS $$
BEGIN
  IF NEW.account_type = 'planner' AND NEW.trial_ends_at IS NULL THEN
    NEW.trial_ends_at := now() + interval '14 days';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS users_start_planner_trial ON users;
CREATE TRIGGER users_start_planner_trial
  BEFORE INSERT OR UPDATE OF account_type ON users
  FOR EACH ROW EXECUTE FUNCTION start_planner_trial();
