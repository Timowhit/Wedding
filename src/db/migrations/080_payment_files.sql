-- ============================================================
--  080: a file on a vendor payment (REQ-119)
--  The receipt or invoice for a payment: one of that vendor's files. Deleting the file keeps the
--  payment.
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE vendor_payments ADD COLUMN IF NOT EXISTS file_id UUID REFERENCES wedding_files(id) ON DELETE SET NULL;
-- Looked up when a file is deleted (ON DELETE SET NULL).
CREATE INDEX IF NOT EXISTS vendor_payments_file_idx ON vendor_payments (file_id) WHERE file_id IS NOT NULL;
