-- ============================================================
--  038: invoices a planner sends their clients, and the payments they record
--  service_packages: a planner's own packages and prices (their library), to start an invoice.
--  invoices: per wedding, issued by a planner and numbered from that planner's own sequence
--  (users.next_invoice_number), with lines, an installment schedule (deposit, installments,
--  final balance) and the payments and refunds the planner records. Nothing is charged here.
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS service_packages (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID          NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT          NOT NULL,
  description TEXT,
  price       NUMERIC(12,2) NOT NULL CHECK (price >= 0),
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS service_packages_user_name_idx ON service_packages (user_id, LOWER(name));

ALTER TABLE users ADD COLUMN IF NOT EXISTS next_invoice_number INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS invoices (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id   UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  -- The planner whose number sequence and business name the invoice carries. Kept (as NULL)
  -- if their account is deleted, so the couple's copy survives.
  issuer_id    UUID        REFERENCES users(id) ON DELETE SET NULL,
  number       INTEGER     NOT NULL CHECK (number > 0),
  title        TEXT        NOT NULL,
  issued_on    DATE        NOT NULL,
  notes        TEXT,
  voided_at    TIMESTAMPTZ,
  void_reason  TEXT,
  -- The next receipt number, so a deleted payment's number is never given to another one.
  next_receipt_no INTEGER  NOT NULL DEFAULT 1,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_issuer_number_idx ON invoices (issuer_id, number);
CREATE INDEX IF NOT EXISTS invoices_wedding_idx ON invoices (wedding_id, issued_on);

CREATE TABLE IF NOT EXISTS invoice_lines (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  UUID          NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT          NOT NULL,
  quantity    NUMERIC(8,2)  NOT NULL CHECK (quantity > 0),
  unit_price  NUMERIC(12,2) NOT NULL CHECK (unit_price >= 0),
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS invoice_lines_invoice_idx ON invoice_lines (invoice_id, created_at);

CREATE TABLE IF NOT EXISTS invoice_installments (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  UUID          NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  label       TEXT          NOT NULL,
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  due_on      DATE          NOT NULL,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS invoice_installments_invoice_idx ON invoice_installments (invoice_id, due_on);

CREATE TABLE IF NOT EXISTS invoice_payments (
  id          UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  UUID          NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  -- Numbered within the invoice for its receipt (INV-0007-R2); never reused.
  receipt_no  INTEGER       NOT NULL CHECK (receipt_no > 0),
  kind        TEXT          NOT NULL CHECK (kind IN ('payment', 'refund')),
  amount      NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  received_on DATE          NOT NULL,
  method      TEXT          NOT NULL CHECK (method IN ('bank', 'card', 'check', 'cash', 'other')),
  note        TEXT,
  created_at  TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS invoice_payments_receipt_idx ON invoice_payments (invoice_id, receipt_no);

-- Reminder emails gain "invoices" (installments the couple owes, for the couple and the planner).
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_reminder_kinds_check;
ALTER TABLE users ADD CONSTRAINT users_reminder_kinds_check
  CHECK (reminder_kinds <@ ARRAY['payments', 'tasks', 'decisions', 'appointments', 'hotels', 'invoices']::text[]);
ALTER TABLE users ALTER COLUMN reminder_kinds
  SET DEFAULT ARRAY['payments', 'tasks', 'decisions', 'appointments', 'hotels', 'invoices']::text[];
-- People who kept every kind on get the new one too; anyone who chose fewer keeps their choice.
UPDATE users SET reminder_kinds = reminder_kinds || ARRAY['invoices']::text[]
 WHERE array_ndims(reminder_kinds) = 1
   AND reminder_kinds @> ARRAY['payments', 'tasks', 'decisions', 'appointments', 'hotels']::text[]
   AND NOT reminder_kinds @> ARRAY['invoices']::text[];
