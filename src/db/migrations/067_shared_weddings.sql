-- ============================================================
--  067: shared client weddings (CLD-018 release 2). A planner in a company adds a colleague to one
--  of their planner weddings as a co-planner (editor); the membership records the company it came
--  through, so leaving or being removed from the company takes away only those memberships.
--  SET NULL keeps a co-planner on the wedding if the company itself is deleted; the owner can
--  remove them as usual. Only adds things. Safe to run more than once.
-- ============================================================
ALTER TABLE wedding_members ADD COLUMN IF NOT EXISTS agency_id UUID REFERENCES agencies(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS wedding_members_agency_idx ON wedding_members (agency_id) WHERE agency_id IS NOT NULL;
