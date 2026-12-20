-- ============================================================
--  060: invoices get their own due date and keep the issuer as issued (CLD-036)
--  due_on: when an invoice without installments is due (owner decision 2026-12-20: 30 days after
--  the issue date unless the planner picks another day). Reminders use it for invoices with no
--  schedule. Existing invoices get issued_on + 30.
--  issuer_name / issuer_email: the planner's business name (or name) and email at the moment the
--  invoice was issued, so a later rename or email change does not rewrite an invoice already sent.
--  Existing invoices take today's values (the best record there is).
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS due_on DATE;
UPDATE invoices SET due_on = issued_on + 30 WHERE due_on IS NULL;
ALTER TABLE invoices ALTER COLUMN due_on SET NOT NULL;

ALTER TABLE invoices ADD COLUMN IF NOT EXISTS issuer_name TEXT;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS issuer_email TEXT;
UPDATE invoices i
   SET issuer_name = COALESCE(NULLIF(u.business_name, ''), u.display_name),
       issuer_email = u.email
  FROM users u
 WHERE u.id = i.issuer_id AND i.issuer_name IS NULL AND i.issuer_email IS NULL;
