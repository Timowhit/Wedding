import { MUSIC_SECTIONS, MUSIC_SECTIONS_MAX } from '../constants.js';
import { isUuid } from '../validators/common.js';
import db, { PG_ERRORS, withTransaction } from './db.js';

const PRESET_SLUGS = MUSIC_SECTIONS.map((section) => section.slug);
/** How a section reference ($2) matches: its id, or a default's slug, always within the wedding. */
const byRef = (ref) => (isUuid(ref) ? 's.id = $2::uuid' : 's.preset = $2');

/**
 * A wedding's music sections in order (REQ-086). A wedding that never had any gets the six
 * defaults first, so every wedding, however it was made, starts the same way; once it has one,
 * deleting sections never brings the defaults back.
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, preset: string|null, name: string|null, track_count: number}>>}
 */
const findSections = async (weddingId) => {
    await db.query(
        `INSERT INTO music_sections (wedding_id, preset, sort_order)
         SELECT $1, p.slug, p.ord - 1 FROM UNNEST($2::text[]) WITH ORDINALITY AS p(slug, ord)
         WHERE NOT EXISTS (SELECT 1 FROM music_sections WHERE wedding_id = $1)
         ON CONFLICT DO NOTHING;`,
        [weddingId, PRESET_SLUGS]
    );
    const result = await db.query(
        `SELECT s.id, s.preset, s.name,
                (SELECT COUNT(*)::int FROM music_tracks t WHERE t.section_id = s.id) AS track_count
         FROM music_sections s
         WHERE s.wedding_id = $1
         ORDER BY s.sort_order, s.created_at, s.id;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * One of the wedding's sections, by id or a default's slug, or null.
 * @param {string} weddingId
 * @param {string} ref - Already checked with readSectionRef.
 * @returns {Promise<{id: string, preset: string|null, name: string|null}|null>}
 */
const findSection = async (weddingId, ref) => {
    const result = await db.query(
        `SELECT s.id, s.preset, s.name FROM music_sections s WHERE s.wedding_id = $1 AND ${byRef(ref)};`,
        [weddingId, ref]
    );
    return result.rows[0] ?? null;
};

/**
 * Adds a section at the end, unless the wedding already has MUSIC_SECTIONS_MAX.
 * @param {string} weddingId
 * @param {string} name - Already validated.
 * @returns {Promise<'added'|'full'|'taken'>} 'taken' when another section has that name.
 */
const addSection = async (weddingId, name) =>
    withTransaction(async (client) => {
        // Lock the wedding so two adds at once cannot pass the limit.
        await client.query(`SELECT id FROM weddings WHERE id = $1 FOR UPDATE;`, [weddingId]);
        const count = await client.query(`SELECT COUNT(*)::int AS n FROM music_sections WHERE wedding_id = $1;`, [
            weddingId
        ]);
        if (count.rows[0].n >= MUSIC_SECTIONS_MAX) return 'full';
        try {
            await client.query('SAVEPOINT add_section;');
            await client.query(
                `INSERT INTO music_sections (wedding_id, name, sort_order)
                 SELECT $1, $2, COALESCE(MAX(sort_order) + 1, 0) FROM music_sections WHERE wedding_id = $1;`,
                [weddingId, name]
            );
        } catch (err) {
            if (err.code !== PG_ERRORS.UNIQUE_VIOLATION) throw err;
            await client.query('ROLLBACK TO SAVEPOINT add_section;');
            return 'taken';
        }
        return 'added';
    });

/**
 * Renames a section: from then on it shows the typed name, even if it was a default.
 * @param {string} weddingId
 * @param {string} ref
 * @param {string} name - Already validated.
 * @returns {Promise<'renamed'|'missing'|'taken'>}
 * @throws {Error} Anything but a name clash (23505).
 */
const renameSection = async (weddingId, ref, name) => {
    try {
        const result = await db.query(
            `UPDATE music_sections s SET name = $3, preset = NULL WHERE s.wedding_id = $1 AND ${byRef(ref)};`,
            [weddingId, ref, name]
        );
        return result.rowCount > 0 ? 'renamed' : 'missing';
    } catch (err) {
        if (err.code === PG_ERRORS.UNIQUE_VIOLATION) return 'taken';
        throw err;
    }
};

/**
 * Moves a section one place up or down, renumbering the wedding's sections.
 * @param {string} weddingId
 * @param {string} ref
 * @param {'up'|'down'} direction
 * @returns {Promise<boolean>} False when there is no such section.
 */
const moveSection = async (weddingId, ref, direction) =>
    withTransaction(async (client) => {
        const rows = await client.query(
            `SELECT id FROM music_sections WHERE wedding_id = $1 ORDER BY sort_order, created_at, id FOR UPDATE;`,
            [weddingId]
        );
        const section = await client.query(
            `SELECT s.id FROM music_sections s WHERE s.wedding_id = $1 AND ${byRef(ref)};`,
            [weddingId, ref]
        );
        if (section.rowCount === 0) return false;
        const ids = rows.rows.map((row) => row.id);
        const from = ids.indexOf(section.rows[0].id);
        const to = direction === 'up' ? from - 1 : from + 1;
        if (to >= 0 && to < ids.length) [ids[from], ids[to]] = [ids[to], ids[from]];
        await client.query(
            `UPDATE music_sections m SET sort_order = t.ord - 1
             FROM UNNEST($2::uuid[]) WITH ORDINALITY AS t(id, ord)
             WHERE m.id = t.id AND m.wedding_id = $1;`,
            [weddingId, ids]
        );
        return true;
    });

/**
 * Deletes a section and its songs, unless it is the wedding's last section.
 * @param {string} weddingId
 * @param {string} ref
 * @returns {Promise<{result: 'deleted'|'missing'|'last', songs: number}>}
 */
const deleteMusicSection = async (weddingId, ref) =>
    withTransaction(async (client) => {
        const rows = await client.query(`SELECT id FROM music_sections WHERE wedding_id = $1 FOR UPDATE;`, [weddingId]);
        const section = await client.query(
            `SELECT s.id, (SELECT COUNT(*)::int FROM music_tracks t WHERE t.section_id = s.id) AS songs
             FROM music_sections s WHERE s.wedding_id = $1 AND ${byRef(ref)};`,
            [weddingId, ref]
        );
        if (section.rowCount === 0) return { result: 'missing', songs: 0 };
        if (rows.rowCount <= 1) return { result: 'last', songs: 0 };
        await client.query(`DELETE FROM music_sections WHERE id = $1 AND wedding_id = $2;`, [
            section.rows[0].id,
            weddingId
        ]);
        return { result: 'deleted', songs: section.rows[0].songs };
    });

/**
 * Every saved track, in playlist order. Group them by `section_id` in the controller.
 * @param {string} weddingId
 * @returns {Promise<Array<{id: string, section_id: string, track_id: string, track_name: string, artist_name: string|null, artwork_url: string|null}>>}
 */
const findTracks = async (weddingId) => {
    const result = await db.query(
        `SELECT id, section_id, track_id, track_name, artist_name, artwork_url
         FROM music_tracks
         WHERE wedding_id = $1 AND section_id IS NOT NULL
         ORDER BY sort_order ASC, created_at ASC, id ASC;`,
        [weddingId]
    );
    return result.rows;
};

/**
 * @param {string} weddingId
 * @returns {Promise<number>}
 */
const countTracks = async (weddingId) => {
    const result = await db.query('SELECT COUNT(*) AS total FROM music_tracks WHERE wedding_id = $1;', [weddingId]);
    return Number(result.rows[0].total);
};

/**
 * Adds a track to the end of one of the wedding's sections. The details come from the music
 * service, never from the form.
 * @param {string} weddingId
 * @param {{sectionId: string, trackId: string, trackName: string, artistName: string|null, artworkUrl: string|null}} values
 * @returns {Promise<boolean>} False when the section already has this track (or is not this wedding's).
 */
const addTrack = async (weddingId, { sectionId, trackId, trackName, artistName, artworkUrl }) => {
    const result = await db.query(
        `INSERT INTO music_tracks (wedding_id, section_id, track_id, track_name, artist_name, artwork_url, sort_order)
         SELECT $1, s.id, $3, $4, $5, $6,
                COALESCE((SELECT MAX(sort_order) + 1 FROM music_tracks WHERE section_id = s.id), 0)
         FROM music_sections s WHERE s.id = $2 AND s.wedding_id = $1
         ON CONFLICT (section_id, track_id) WHERE section_id IS NOT NULL DO NOTHING;`,
        [weddingId, sectionId, trackId, trackName, artistName, artworkUrl]
    );
    return result.rowCount > 0;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<string|null>} The deleted row's track_name (for the activity log), or null when it is not in this wedding.
 */
const deleteTrack = async (id, weddingId) => {
    const result = await db.query('DELETE FROM music_tracks WHERE id = $1 AND wedding_id = $2 RETURNING track_name;', [
        id,
        weddingId
    ]);
    return result.rows[0]?.track_name ?? null;
};

/**
 * Removes every track in one section, keeping the section.
 * @param {string} weddingId
 * @param {string} sectionId - One of this wedding's sections (findSection).
 * @returns {Promise<number>} How many tracks were removed.
 */
const deleteSection = async (weddingId, sectionId) => {
    const result = await db.query('DELETE FROM music_tracks WHERE wedding_id = $1 AND section_id = $2;', [
        weddingId,
        sectionId
    ]);
    return result.rowCount;
};

/**
 * Moves a track one place up or down in its section. The section is renumbered first, so older
 * tracks that all share sort_order 0 get a real order.
 * @param {string} id
 * @param {string} weddingId
 * @param {'up'|'down'} direction
 * @returns {Promise<boolean>} False when there is no such track.
 */
const moveTrack = async (id, weddingId, direction) =>
    withTransaction(async (client) => {
        const track = await client.query(
            // No row lock here: locking this row and then the section could deadlock with another move.
            `SELECT section_id FROM music_tracks WHERE id = $1 AND wedding_id = $2 AND section_id IS NOT NULL;`,
            [id, weddingId]
        );
        if (track.rowCount === 0) return false;
        const { section_id: sectionId } = track.rows[0];
        const rows = await client.query(
            `SELECT id FROM music_tracks WHERE wedding_id = $1 AND section_id = $2
             ORDER BY sort_order, created_at, id FOR UPDATE;`,
            [weddingId, sectionId]
        );
        const ids = rows.rows.map((row) => row.id);
        const from = ids.indexOf(id);
        const to = direction === 'up' ? from - 1 : from + 1;
        if (to >= 0 && to < ids.length) [ids[from], ids[to]] = [ids[to], ids[from]];
        await client.query(
            `UPDATE music_tracks m SET sort_order = t.ord - 1
             FROM UNNEST($2::uuid[]) WITH ORDINALITY AS t(id, ord)
             WHERE m.id = t.id AND m.wedding_id = $1;`,
            [weddingId, ids]
        );
        return true;
    });

export {
    findSections,
    findSection,
    addSection,
    renameSection,
    moveSection,
    deleteMusicSection,
    findTracks,
    countTracks,
    addTrack,
    moveTrack,
    deleteTrack,
    deleteSection
};
