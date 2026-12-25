-- ============================================================
--  076: drop two columns nothing reads or writes any more, now that the migrations that copied
--  them have run in production (owner confirmed 2026-12-25).
--  - users.brand_palette (CLD-099): copied into planners' own colours by 054 (whose comment calls
--    this task CLD-083, its number before it was renumbered).
--  - music_tracks.section and its old unique constraint (CLD-104): every song moved to
--    music_sections through section_id by 066. Its old index goes with the column.
--  music_tracks.section_id then becomes NOT NULL, unless a song is still without a section (one
--  saved with a blank name before 066, which nothing shows): that is reported and left alone,
--  and running this again after it is fixed finishes the job. Safe to run more than once.
-- ============================================================

ALTER TABLE users DROP COLUMN IF EXISTS brand_palette;

ALTER TABLE music_tracks DROP CONSTRAINT IF EXISTS uq_music_wedding_section_track;
ALTER TABLE music_tracks DROP COLUMN IF EXISTS section;

DO $$
DECLARE
  homeless INTEGER;
BEGIN
  SELECT COUNT(*) INTO homeless FROM music_tracks WHERE section_id IS NULL;
  IF homeless = 0 THEN
    ALTER TABLE music_tracks ALTER COLUMN section_id SET NOT NULL;
  ELSE
    RAISE NOTICE '076: % song(s) have no music section; music_tracks.section_id stays nullable', homeless;
  END IF;
END $$;
