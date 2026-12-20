-- ============================================================
--  064: music sections a wedding's editors can add, rename, reorder and delete (REQ-086).
--  A section is either one of the six defaults, still translated (`preset`, its slug), or a name
--  someone typed (`name`). Every wedding with songs gets the six defaults now and each song is
--  moved to its section; other weddings get them the first time the music page opens.
--  music_tracks.section is no longer read or written; a later migration drops it (CLD-104).
--  Only adds things. Safe to run more than once.
-- ============================================================

CREATE TABLE IF NOT EXISTS music_sections (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  wedding_id  UUID        NOT NULL REFERENCES weddings(id) ON DELETE CASCADE,
  preset      TEXT,
  name        TEXT,
  sort_order  INTEGER     NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT music_sections_named CHECK ((preset IS NULL) <> (name IS NULL)),
  CONSTRAINT music_sections_name_length CHECK (name IS NULL OR char_length(name) BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX IF NOT EXISTS music_sections_preset_idx ON music_sections (wedding_id, preset) WHERE preset IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS music_sections_name_idx ON music_sections (wedding_id, lower(name)) WHERE name IS NOT NULL;
CREATE INDEX IF NOT EXISTS music_sections_wedding_idx ON music_sections (wedding_id, sort_order);

ALTER TABLE music_tracks ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES music_sections(id) ON DELETE CASCADE;
ALTER TABLE music_tracks ALTER COLUMN section DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS music_tracks_section_track_idx ON music_tracks (section_id, track_id) WHERE section_id IS NOT NULL;

-- The six defaults, in ceremony order, for every wedding that has songs.
INSERT INTO music_sections (wedding_id, preset, sort_order)
SELECT w.wedding_id, p.slug, p.ord - 1
FROM (SELECT DISTINCT wedding_id FROM music_tracks WHERE wedding_id IS NOT NULL) w
CROSS JOIN UNNEST(ARRAY['processional', 'ceremony', 'cocktail-hour', 'first-dance', 'reception', 'last-dance'])
     WITH ORDINALITY AS p(slug, ord)
WHERE NOT EXISTS (SELECT 1 FROM music_sections s WHERE s.wedding_id = w.wedding_id)
ON CONFLICT DO NOTHING;

-- Each song to the default it was saved under (stored by its English name).
UPDATE music_tracks t SET section_id = s.id
FROM (VALUES ('Processional', 'processional'), ('Ceremony', 'ceremony'), ('Cocktail Hour', 'cocktail-hour'),
             ('First Dance', 'first-dance'), ('Reception', 'reception'), ('Last Dance', 'last-dance')) AS m(name, slug),
     music_sections s
WHERE t.section_id IS NULL AND t.section = m.name AND s.wedding_id = t.wedding_id AND s.preset = m.slug;

-- Anything saved under another name keeps it, as a section of its own after the defaults. Names
-- that differ only in case become one section, spelled as on its earliest song.
INSERT INTO music_sections (wedding_id, name, sort_order)
SELECT DISTINCT ON (t.wedding_id, lower(left(btrim(t.section), 60))) t.wedding_id, left(btrim(t.section), 60), 100
FROM music_tracks t
WHERE t.section_id IS NULL AND t.wedding_id IS NOT NULL AND btrim(COALESCE(t.section, '')) <> ''
ORDER BY t.wedding_id, lower(left(btrim(t.section), 60)), t.created_at, t.id
ON CONFLICT DO NOTHING;
UPDATE music_tracks t SET section_id = s.id
FROM music_sections s
WHERE t.section_id IS NULL AND s.wedding_id = t.wedding_id AND lower(s.name) = lower(left(btrim(t.section), 60));
