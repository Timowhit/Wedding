-- ============================================================
--  079: a vendor confirms their own times on the event-day schedule (REQ-118)
--  When the linked vendor said "yes, we'll be there then". Cleared by the app when the time, the
--  place or the vendor of the item changes, so an old yes never stands for a new plan.
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE schedule_items ADD COLUMN IF NOT EXISTS vendor_confirmed_at TIMESTAMPTZ;
