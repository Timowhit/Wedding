import { readFile } from 'node:fs/promises';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { realFetch, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const id = (n) => `Track${String(n).padStart(17, '0')}`; // 22 base-62 characters, like a Spotify id
const TITLES = { [id(1)]: 'First Light', [id(2)]: 'Second Wind', [id(3)]: 'Third Time' };

/** Spotify's oEmbed endpoint: a title and a cover for a public track URL, no keys needed. */
const fakeOembed = (calls) => async (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.host !== 'open.spotify.com' || url.pathname !== '/oembed') return realFetch(input, options);
    calls.push(url);
    const trackId = /\/track\/([A-Za-z0-9]{22})$/.exec(url.searchParams.get('url') ?? '')?.[1];
    if (!TITLES[trackId]) return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    return new Response(
        JSON.stringify({
            title: TITLES[trackId],
            thumbnail_url:
                trackId === id(3) ? 'https://evil.example/x.png' : 'https://image-cdn-ak.spotifycdn.com/image/abc'
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
    );
};

describe('DJ page: songs from Spotify links, in order, played in the page', { skip: skipWithoutDb }, () => {
    let app;
    let owner;
    let viewer;
    let weddingId;
    const calls = [];
    const q = (sql, params) => app.pool.query(sql, params);
    // A section by its default's English name (as songs were stored before REQ-086) or its typed name.
    const order = async (section) =>
        (
            await q(
                `SELECT t.track_id FROM music_tracks t JOIN music_sections s ON s.id = t.section_id
                 WHERE t.wedding_id = $1 AND (s.name = $2 OR initcap(replace(s.preset, '-', ' ')) = $2)
                 ORDER BY t.sort_order, t.created_at, t.id;`,
                [weddingId, section]
            )
        ).rows.map((row) => row.track_id);
    const rowId = async (trackId) =>
        (await q(`SELECT id FROM music_tracks WHERE track_id = $1;`, [trackId])).rows[0].id;

    before(async () => {
        app = await startTestApp(); // no Spotify keys: search is off, links still work
        globalThis.fetch = fakeOembed(calls);
        owner = await registeredClient(app.baseUrl, 'Dee', 'dee@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vic', 'vic@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'dee@example.com';`
            )
        ).rows[0].wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vic@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(async () => {
        globalThis.fetch = realFetch;
        await app?.close();
    });

    it('is in the menu without Spotify keys, with a form to add a song by its link', async () => {
        const page = (await owner.get('/music')).body;
        assert.match(page, /href="\/music"/);
        assert.match(page, /action="\/music\/links"/);
    });

    it('adds a song from a Spotify link; its title and cover come from Spotify, not the form', async () => {
        const added = await owner.post('/music/links', {
            link: `https://open.spotify.com/intl-es/track/${id(1)}?si=abc123`,
            section: 'reception',
            track_name: 'Injected'
        });
        assert.equal(added.status, 302);
        const row = (
            await q(
                `SELECT s.preset AS section, t.track_name, t.artwork_url
                 FROM music_tracks t JOIN music_sections s ON s.id = t.section_id WHERE t.track_id = $1;`,
                [id(1)]
            )
        ).rows[0];
        assert.deepEqual(row, {
            section: 'reception',
            track_name: 'First Light',
            artwork_url: 'https://image-cdn-ak.spotifycdn.com/image/abc'
        });
        assert.ok(calls.length > 0, 'looked up on the server');

        await owner.post('/music/links', { link: `spotify:track:${id(2)}`, section: 'reception' });
        await owner.post('/music/links', { link: id(3), section: 'reception' });
        const third = (await q(`SELECT artwork_url FROM music_tracks WHERE track_id = $1;`, [id(3)])).rows[0];
        assert.equal(third.artwork_url, null, 'a cover from another host is dropped');
        assert.deepEqual(await order('Reception'), [id(1), id(2), id(3)], 'new songs go to the end');
    });

    it('refuses links that are not Spotify tracks, and tracks Spotify does not know', async () => {
        const bad = await owner.post('/music/links', { link: 'https://evil.example/track/x', section: 'reception' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /aria-invalid="true"/);
        const unknown = await owner.post('/music/links', {
            link: `https://open.spotify.com/track/${'Z'.repeat(22)}`,
            section: 'reception'
        });
        assert.equal(unknown.status, 400, 'shown on the form, with the link kept');
        assert.match(unknown.body, /Spotify doesn’t know that song/);
        assert.match(unknown.body, /value="https:\/\/open\.spotify\.com\/track\/Z{22}"/);
        assert.equal((await owner.post('/music/links', { link: id(1), section: 'nope' })).status, 400);
    });

    it('moves a song up or down within its section', async () => {
        await owner.post(`/music/tracks/${await rowId(id(3))}/move`, { direction: 'up' });
        assert.deepEqual(await order('Reception'), [id(1), id(3), id(2)]);
        await owner.post(`/music/tracks/${await rowId(id(1))}/move`, { direction: 'up' });
        assert.deepEqual(await order('Reception'), [id(1), id(3), id(2)], 'the first stays first');
        await owner.post(`/music/tracks/${await rowId(id(1))}/move`, { direction: 'down' });
        assert.deepEqual(await order('Reception'), [id(3), id(1), id(2)]);
        await viewer.get('/music');
        await viewer.post(`/music/tracks/${await rowId(id(2))}/move`, { direction: 'up' });
        assert.deepEqual(await order('Reception'), [id(3), id(1), id(2)], 'viewers cannot reorder');
    });

    it('each section has a player that plays its songs in order, allowed by the page policy', async () => {
        const response = await owner.get('/music');
        assert.match(response.body, new RegExp(`data-dj-player[^>]*data-tracks="${id(3)},${id(1)},${id(2)}"`));
        assert.match(
            response.body,
            new RegExp(
                `<li class="track"[^>]*>\\s*<iframe class="track__player" src="https:\\/\\/open\\.spotify\\.com\\/embed\\/track\\/${id(1)}"[^>]*title="Spotify player for First Light"`
            ),
            'each song row is Spotify’s player, named for the song (REQ-087)'
        );
        assert.doesNotMatch(response.body, /track__preview|<summary>Preview<\/summary>/, 'no separate preview');
        assert.match(response.body, /Signed in to Spotify Premium in this browser, you hear whole songs/);
        const policy = response.headers.get('content-security-policy');
        assert.match(policy, /script-src[^;]*https:\/\/open\.spotify\.com\/embed\//, 'only Spotify’s embed scripts');
        assert.doesNotMatch(policy, /script-src[^;]*https:\/\/open\.spotify\.com[ ;]/, 'not the whole host');
        assert.match(
            response.headers.get('content-security-policy'),
            /img-src[^;]*https:\/\/image-cdn-ak\.spotifycdn\.com/
        );
    });

    it('copies a section’s songs as Spotify links in the app’s order, also as plain text (REQ-088)', async () => {
        const link = (n) => `https://open.spotify.com/track/${id(n)}`;
        const page = (await owner.get('/music')).body;
        const reception = (await q(`SELECT id FROM music_sections WHERE preset = 'reception';`)).rows[0].id;
        assert.match(
            page,
            new RegExp(`<textarea id="music-links-${reception}"[^>]*>${link(3)}\n${link(1)}\n${link(2)}</textarea>`)
        );
        assert.match(page, new RegExp(`data-copy="music-links-${reception}"`));
        assert.match(page, new RegExp(`href="/music/export\\.txt\\?section=${reception}"`));
        assert.equal(
            (await viewer.get(`/music/export.txt?section=${reception}`)).body,
            `${link(3)}\n${link(1)}\n${link(2)}\n`
        );

        const text = await viewer.get('/music/export.txt?section=reception');
        assert.equal(text.status, 200, 'any member can read it');
        assert.match(text.headers.get('content-type'), /^text\/plain; charset=utf-8/);
        assert.equal(text.body, `${link(3)}\n${link(1)}\n${link(2)}\n`);
        assert.equal((await owner.get('/music/export.txt')).body, `${link(3)}\n${link(1)}\n${link(2)}\n`);
        assert.equal((await owner.get('/music/export.txt?section=first-dance')).body, '', 'an empty section');
        assert.equal((await owner.get('/music/export.txt?section=nope')).status, 404);

        const stranger = await registeredClient(app.baseUrl, 'Sam', 'sam@example.com');
        assert.equal((await stranger.get('/music/export.txt')).body, '', 'only the active wedding’s songs');
    });
    it('editors add, rename, reorder and delete sections; the last one stays (REQ-086)', async () => {
        const sectionsOf = async () =>
            (
                await q(
                    `SELECT id, preset, name FROM music_sections WHERE wedding_id = $1 ORDER BY sort_order, created_at, id;`,
                    [weddingId]
                )
            ).rows;
        const labels = async () => (await sectionsOf()).map((s) => s.name ?? s.preset);
        assert.deepEqual(await labels(), [
            'processional',
            'ceremony',
            'cocktail-hour',
            'first-dance',
            'reception',
            'last-dance'
        ]);
        const page = (await owner.get('/music')).body;
        assert.match(page, /id="music-sections"/);
        assert.doesNotMatch((await viewer.get('/music')).body, /id="music-sections"/, 'viewers only read');

        // Add, with the name checked and unique whatever its case.
        assert.equal((await owner.post('/music/sections', { name: '  Dinner  ' })).location, '/music#music-sections');
        assert.equal((await owner.post('/music/sections', { name: 'dinner' })).status, 400);
        assert.equal((await owner.post('/music/sections', { name: '' })).status, 400);
        const tooLong = await owner.post('/music/sections', { name: 'x'.repeat(61) });
        assert.equal(tooLong.status, 400);
        assert.match(tooLong.body, /value="x{61}"/, 'what was typed comes back');
        assert.equal((await viewer.post('/music/sections', { name: 'Viewer set' })).location, '/music');
        assert.deepEqual((await labels()).slice(-1), ['Dinner']);

        // Rename a default: its songs stay, and the typed name shows from then on.
        const reception = (await sectionsOf()).find((s) => s.preset === 'reception').id;
        // Saving a default unchanged keeps it a translated default.
        await owner.post(`/music/sections/${reception}/rename`, { name: 'Reception' });
        assert.equal((await sectionsOf()).find((s) => s.id === reception).preset, 'reception');
        await owner.post(`/music/sections/${reception}/rename`, { name: 'Party' });
        assert.deepEqual(await order('Party'), [id(3), id(1), id(2)]);
        assert.match((await owner.get('/music')).body, /id="playlist-[^"]+">Party/);
        assert.equal((await owner.post(`/music/sections/${reception}/rename`, { name: 'DINNER' })).status, 400);

        // Reorder.
        const dinner = (await sectionsOf()).find((s) => s.name === 'Dinner').id;
        await owner.post(`/music/sections/${dinner}/move`, { direction: 'up' });
        assert.deepEqual((await labels()).slice(-2), ['Dinner', 'last-dance']);

        // Songs can go to a new section, by its id; another wedding's section is not found.
        await owner.post('/music/links', { link: id(1), section: dinner });
        assert.deepEqual(await order('Dinner'), [id(1)]);
        const stranger = await registeredClient(app.baseUrl, 'Kit', 'kit@example.com');
        await stranger.get('/music');
        assert.equal((await stranger.post(`/music/sections/${dinner}/rename`, { name: 'Mine' })).status, 404);
        assert.equal((await stranger.post(`/music/sections/${dinner}/delete`, {})).status, 404);
        assert.equal((await stranger.post('/music/links', { link: id(2), section: dinner })).status, 400);
        assert.equal((await stranger.get(`/music/export.txt?section=${dinner}`)).status, 404);

        // Delete: the section goes with its songs.
        await owner.post(`/music/sections/${reception}/delete`, {});
        assert.match((await owner.get('/music')).body, /Section Party deleted, with 3 songs/);
        assert.deepEqual(await order('Party'), []);
        assert.equal(
            (await q(`SELECT COUNT(*)::int AS n FROM music_tracks WHERE wedding_id = $1;`, [weddingId])).rows[0].n,
            1
        );
        for (const section of (await sectionsOf()).slice(1))
            await owner.post(`/music/sections/${section.id}/delete`, {});
        const [last] = await sectionsOf();
        assert.equal((await sectionsOf()).length, 1);
        assert.equal((await owner.post(`/music/sections/${last.id}/delete`, {})).location, '/music#music-sections');
        assert.match((await owner.get('/music')).body, /Keep at least one section/);
        await owner.get('/music');
        assert.equal((await sectionsOf()).length, 1, 'the defaults do not come back either');

        // At most MUSIC_SECTIONS_MAX (20).
        for (let n = 2; n <= 20; n += 1) await owner.post('/music/sections', { name: `Set ${n}` });
        assert.equal((await sectionsOf()).length, 20);
        const full = await owner.post('/music/sections', { name: 'One more' });
        assert.equal(full.status, 400);
        assert.match(full.body, /up to 20 sections/);
    });

    it('migration 066 moves songs saved before sections into them, keeping odd names (REQ-086)', async () => {
        const other = (await q(`INSERT INTO weddings (name) VALUES ('Old songs') RETURNING id;`)).rows[0].id;
        // The schema as 066 found it: music_tracks.section was dropped by 076 (CLD-104).
        await q(`ALTER TABLE music_tracks ADD COLUMN section TEXT, ALTER COLUMN section_id DROP NOT NULL;`);
        await q(
            // Two spellings of one name: the section is spelled as on the earliest song.
            `INSERT INTO music_tracks (wedding_id, section, track_id, track_name, sort_order, created_at) VALUES
             ($1, 'First Dance', 'a', 'Old first dance', 0, now()),
             ($1, 'Encore', 'b', 'Old encore', 0, now() - interval '1 minute'),
             ($1, 'encore', 'c', 'Old encore 2', 1, now());`,
            [other]
        );
        const sql = await readFile(new URL('../../src/db/migrations/066_music_sections.sql', import.meta.url), 'utf8');
        await q(sql);
        await q(sql);
        const drop = await readFile(
            new URL('../../src/db/migrations/076_drop_retired_columns.sql', import.meta.url),
            'utf8'
        );
        await q(drop);
        await q(drop);
        const rows = (
            await q(
                `SELECT t.track_name, COALESCE(s.name, s.preset) AS section
                 FROM music_tracks t JOIN music_sections s ON s.id = t.section_id
                 WHERE t.wedding_id = $1 ORDER BY t.track_name;`,
                [other]
            )
        ).rows;
        assert.deepEqual(rows, [
            { track_name: 'Old encore', section: 'Encore' },
            { track_name: 'Old encore 2', section: 'Encore' },
            { track_name: 'Old first dance', section: 'first-dance' }
        ]);
        assert.equal(
            (await q(`SELECT COUNT(*)::int AS n FROM music_sections WHERE wedding_id = $1;`, [other])).rows[0].n,
            7
        );
    });

    it('migration 076 drops the old section column and requires a section, unless a song still has none (CLD-104)', async () => {
        const column = async (name) =>
            (
                await q(
                    `SELECT is_nullable FROM information_schema.columns
                     WHERE table_name = 'music_tracks' AND column_name = $1;`,
                    [name]
                )
            ).rows[0]?.is_nullable;
        assert.equal(await column('section'), undefined, 'the old column is gone');
        assert.equal(await column('section_id'), 'NO', 'every song has a section');
        const drop = await readFile(
            new URL('../../src/db/migrations/076_drop_retired_columns.sql', import.meta.url),
            'utf8'
        );
        await q(`ALTER TABLE music_tracks ALTER COLUMN section_id DROP NOT NULL;`);
        const other = (await q(`INSERT INTO weddings (name) VALUES ('Blank section') RETURNING id;`)).rows[0].id;
        await q(`INSERT INTO music_tracks (wedding_id, track_id, track_name) VALUES ($1, 'z', 'No section');`, [other]);
        await q(drop);
        assert.equal(await column('section_id'), 'YES', 'a song without a section is left alone, not lost');
        assert.equal(
            (await q(`SELECT COUNT(*)::int AS n FROM music_tracks WHERE wedding_id = $1;`, [other])).rows[0].n,
            1
        );
        await q(`DELETE FROM weddings WHERE id = $1;`, [other]);
        await q(drop);
        assert.equal(await column('section_id'), 'NO', 'running it again once fixed finishes the job');
    });
});
