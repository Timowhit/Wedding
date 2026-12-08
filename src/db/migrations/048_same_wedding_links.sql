-- ============================================================
--  048: links between a wedding's rows stay inside that wedding (CLD-007, CLD-010)
--  A vendor member, a vendor invite, an appointment's vendor and a guest's hotel block must
--  belong to the same wedding as the row that points at them. The app already checks this;
--  now the database refuses it too.
--
--  How: vendors and hotel_blocks get a UNIQUE (id, wedding_id) key, and each link gets a second,
--  composite foreign key (link_id, wedding_id). The existing single-column foreign keys stay and
--  keep their delete behaviour (CASCADE or SET NULL). The composite keys are NO ACTION, which
--  PostgreSQL checks after those actions at the end of the statement, and with the default
--  MATCH SIMPLE a NULL link is never checked, so deleting a vendor or a hotel block works as
--  before.
--
--  Existing rows that already break the rule: an appointment's vendor and a guest's hotel block
--  are optional, so a wrong link is cleared (it pointed at another wedding's row and was never
--  shown). A vendor member or vendor invite cannot lose its vendor (wedding_members_vendor_check),
--  so the migration stops with a message instead of deleting anyone's access.
--  Safe to run more than once.
-- ============================================================

UPDATE appointments a SET vendor_id = NULL
  FROM vendors v
 WHERE v.id = a.vendor_id AND v.wedding_id IS DISTINCT FROM a.wedding_id;

UPDATE guests g SET hotel_block_id = NULL
  FROM hotel_blocks h
 WHERE h.id = g.hotel_block_id AND h.wedding_id IS DISTINCT FROM g.wedding_id;

DO $$
DECLARE
  bad_members INT;
  bad_invites INT;
BEGIN
  SELECT COUNT(*) INTO bad_members FROM wedding_members m JOIN vendors v ON v.id = m.vendor_id
   WHERE v.wedding_id IS DISTINCT FROM m.wedding_id;
  SELECT COUNT(*) INTO bad_invites FROM wedding_invites i JOIN vendors v ON v.id = i.vendor_id
   WHERE v.wedding_id IS DISTINCT FROM i.wedding_id;
  IF bad_members > 0 OR bad_invites > 0 THEN
    RAISE EXCEPTION '048: % vendor member(s) and % vendor invite(s) point at another wedding''s vendor; fix them by hand, then migrate again',
      bad_members, bad_invites;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vendors_id_wedding_key') THEN
    ALTER TABLE vendors ADD CONSTRAINT vendors_id_wedding_key UNIQUE (id, wedding_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hotel_blocks_id_wedding_key') THEN
    ALTER TABLE hotel_blocks ADD CONSTRAINT hotel_blocks_id_wedding_key UNIQUE (id, wedding_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wedding_members_vendor_same_wedding_fkey') THEN
    ALTER TABLE wedding_members ADD CONSTRAINT wedding_members_vendor_same_wedding_fkey
      FOREIGN KEY (vendor_id, wedding_id) REFERENCES vendors (id, wedding_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wedding_invites_vendor_same_wedding_fkey') THEN
    ALTER TABLE wedding_invites ADD CONSTRAINT wedding_invites_vendor_same_wedding_fkey
      FOREIGN KEY (vendor_id, wedding_id) REFERENCES vendors (id, wedding_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_vendor_same_wedding_fkey') THEN
    ALTER TABLE appointments ADD CONSTRAINT appointments_vendor_same_wedding_fkey
      FOREIGN KEY (vendor_id, wedding_id) REFERENCES vendors (id, wedding_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'guests_hotel_block_same_wedding_fkey') THEN
    ALTER TABLE guests ADD CONSTRAINT guests_hotel_block_same_wedding_fkey
      FOREIGN KEY (hotel_block_id, wedding_id) REFERENCES hotel_blocks (id, wedding_id);
  END IF;
END $$;
