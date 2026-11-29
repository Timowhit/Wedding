-- ============================================================
--  025: vendor role
--  A vendor (florist, DJ...) can join a wedding linked to their own vendor entry, and sees
--  only that vendor's page, the event-day schedule, the venue layout and appointments linked
--  to them. Deleting the vendor removes the access (and any open invite for it).
--  Only adds things. Safe to run more than once.
-- ============================================================

ALTER TABLE wedding_members ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES vendors(id) ON DELETE CASCADE;
ALTER TABLE wedding_invites ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES vendors(id) ON DELETE CASCADE;
ALTER TABLE appointments    ADD COLUMN IF NOT EXISTS vendor_id UUID REFERENCES vendors(id) ON DELETE SET NULL;

ALTER TABLE wedding_members DROP CONSTRAINT IF EXISTS wedding_members_role_check;
ALTER TABLE wedding_members ADD CONSTRAINT wedding_members_role_check
  CHECK (role IN ('owner', 'editor', 'client', 'viewer', 'vendor'));
ALTER TABLE wedding_invites DROP CONSTRAINT IF EXISTS wedding_invites_role_check;
ALTER TABLE wedding_invites ADD CONSTRAINT wedding_invites_role_check
  CHECK (role IN ('editor', 'client', 'viewer', 'planner', 'vendor'));

-- A vendor member always has its vendor, and only vendor members have one.
ALTER TABLE wedding_members DROP CONSTRAINT IF EXISTS wedding_members_vendor_check;
ALTER TABLE wedding_members ADD CONSTRAINT wedding_members_vendor_check
  CHECK ((role = 'vendor') = (vendor_id IS NOT NULL));
ALTER TABLE wedding_invites DROP CONSTRAINT IF EXISTS wedding_invites_vendor_check;
ALTER TABLE wedding_invites ADD CONSTRAINT wedding_invites_vendor_check
  CHECK ((role = 'vendor') = (vendor_id IS NOT NULL));
