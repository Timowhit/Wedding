-- ============================================================
--  065: the standard tasks a booked vendor adds (CLD-051) remember their vendor and which task
--  they are, so renaming the vendor renames them and booking the same vendor again does not add
--  a second set. Tasks added before this stay as they were (not linked).
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE checklist_tasks ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES vendors(id) ON DELETE SET NULL;
ALTER TABLE checklist_tasks ADD COLUMN IF NOT EXISTS vendor_task TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS checklist_tasks_vendor_task_idx
    ON checklist_tasks (vendor_id, vendor_task) WHERE vendor_id IS NOT NULL AND vendor_task IS NOT NULL;
