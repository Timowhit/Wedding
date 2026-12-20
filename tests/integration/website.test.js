import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

const SITE = {
    slug: 'ana-and-luis',
    headline: 'Ana & Luis are getting married',
    welcome: 'We can’t wait to celebrate with you.',
    venue_name: 'Hill House',
    venue_address: '12 Orchard Lane, Boulder',
    travel: 'Park behind the barn.',
    stay: 'Rooms held at the Inn until May 1.',
    show_schedule: 'on',
    published: 'on'
};

describe('wedding website: a public page the couple can share', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let other;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        other = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        await q(
            `UPDATE weddings SET name = 'Ana & Luis', wedding_date = '2027-06-12', theme_colors = NULL WHERE id = $1;`,
            [weddingId]
        );
        await q(
            `INSERT INTO schedule_items (wedding_id, starts_at, title, location, contact, notes) VALUES
               ($1, '15:00', 'Ceremony', 'The garden', '555-0101', 'Florist arrives at 13:00'),
               ($1, '18:00', 'Dinner', 'The barn', NULL, NULL);
             INSERT INTO schedule_items (wedding_id, starts_at, title, phase) VALUES
               ($1, '12:00', 'Set out chairs', 'setup'), ($1, '23:30', 'Load the van', 'teardown');
             INSERT INTO guests (wedding_id, name) VALUES ($1, 'Secret Guest');`.replaceAll('$1', `'${weddingId}'`)
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the website page is in the menu; an editor sets the address and what it says', async () => {
        const page = await ana.get('/website');
        assert.equal(page.status, 200);
        assert.match(page.body, /href="\/website"/);
        const saved = await ana.post('/website', SITE);
        assert.equal(saved.location, '/website');
        assert.match(textOf((await ana.get('/website')).body), /\/w\/ana-and-luis/);
    });

    it('anyone with the address sees it without signing in: no contacts, notes or guests', async () => {
        const visitor = new TestClient(app.baseUrl);
        const site = await visitor.get('/w/ana-and-luis');
        assert.equal(site.status, 200);
        assert.equal(site.headers.get('cache-control'), 'private, no-cache', 'revalidated, so unpublishing is at once');
        const text = textOf(site.body);
        assert.match(text, /Ana & Luis are getting married/);
        assert.match(text, /Saturday, June 12, 2027/);
        assert.match(text, /Hill House/);
        assert.match(text, /12 Orchard Lane, Boulder/);
        assert.match(text, /Park behind the barn/);
        assert.match(text, /Rooms held at the Inn/);
        assert.match(text, /3:00 PM Ceremony The garden/);
        assert.match(text, /Dinner/);
        assert.doesNotMatch(text, /555-0101|Florist arrives|Secret Guest/);
        assert.doesNotMatch(text, /Set out chairs|Load the van/, 'setup and teardown are for the team only');
        assert.match(site.headers.get('x-robots-tag') ?? '', /noindex/);
    });

    it('an item after midnight comes after the evening on the public schedule (CLD-016)', async () => {
        await app.pool.query(
            `INSERT INTO schedule_items (wedding_id, starts_at, title) VALUES ($1, '00:30', 'Sparkler send-off');`,
            [weddingId]
        );
        const text = textOf((await new TestClient(app.baseUrl).get('/w/ana-and-luis')).body);
        assert.match(text, /Ceremony[\s\S]*Dinner[\s\S]*Sparkler send-off/);
        await app.pool.query(`DELETE FROM schedule_items WHERE title = 'Sparkler send-off';`);
    });

    it('the schedule can be left off', async () => {
        await ana.get('/website');
        await ana.post('/website', { ...SITE, show_schedule: '' });
        const text = textOf((await new TestClient(app.baseUrl).get('/w/ana-and-luis')).body);
        assert.doesNotMatch(text, /Ceremony/);
    });

    it('an unpublished site, or an unknown address, is not found', async () => {
        await ana.get('/website');
        await ana.post('/website', { ...SITE, published: '' });
        assert.equal((await new TestClient(app.baseUrl).get('/w/ana-and-luis')).status, 404);
        assert.equal((await new TestClient(app.baseUrl).get('/w/nobody-here')).status, 404);
        await ana.post('/website', SITE);
    });

    it('the address must be free, simple and not one of the site’s own words', async () => {
        await other.get('/website');
        const taken = await other.post('/website', { ...SITE, headline: 'Oli' });
        assert.equal(taken.status, 400);
        assert.match(textOf(taken.body), /already taken/);
        for (const slug of ['Bad Slug!', 'ab', 'admin']) {
            assert.equal((await other.post('/website', { ...SITE, slug })).status, 400, slug);
        }
        const kept = await other.post('/website', { ...SITE, slug: 'Bad Slug!' });
        assert.match(kept.body, /value="bad slug!"/, 'what was typed is kept, in lower case');
    });

    it('viewers see the address but cannot change the site', async () => {
        const page = await viewer.get('/website');
        assert.match(textOf(page.body), /\/w\/ana-and-luis/);
        assert.doesNotMatch(page.body, /<form method="post" action="\/website"/);
        await viewer.post('/website', { ...SITE, headline: 'Hijacked' });
        const text = textOf((await new TestClient(app.baseUrl).get('/w/ana-and-luis')).body);
        assert.doesNotMatch(text, /Hijacked/);
    });

    it('the site uses the wedding’s own colours when it has them', async () => {
        await q(`UPDATE weddings SET theme_colors = 'a85a73-3d3535-c9a227-n' WHERE id = $1;`, [weddingId]);
        const site = await new TestClient(app.baseUrl).get('/w/ana-and-luis');
        assert.match(site.body, /href="\/css\/custom\/a85a73-3d3535-c9a227-n\.css"/);
    });

    it('a signed-in visitor’s saved offline pages are left alone by the public page', async () => {
        const site = await ana.get('/w/ana-and-luis');
        assert.equal(site.status, 200);
        assert.equal(site.headers.get('x-fp-wedding'), null, 'no "wedding changed" signal to the offline worker');
        assert.doesNotMatch(site.body, /<body[^>]*data-offline/);
        assert.match(site.headers.get('cache-control') ?? '', /private/);
    });

    it('a new site’s suggested address is hard to guess', async () => {
        const fresh = await registeredClient(app.baseUrl, 'Fay', 'fay@example.com');
        const suggested = async () => /id="slug"[^>]*value="([^"]*)"/.exec((await fresh.get('/website')).body)?.[1];
        const first = await suggested();
        assert.match(first, /^fay-s-wedding-[a-z0-9]{4}$/, first);
        assert.notEqual(await suggested(), first, 'a random ending each time');
    });

    it('capitals in an address are lower-cased, when saved and when visited', async () => {
        await ana.get('/website');
        await ana.post('/website', { ...SITE, slug: 'Ana-And-Luis' });
        const visit = await new TestClient(app.baseUrl).get('/w/Ana-And-Luis');
        assert.equal(visit.status, 301);
        assert.equal(visit.location, '/w/ana-and-luis');
    });

    it('members can preview an unpublished site; everyone else gets not found', async () => {
        await ana.get('/website');
        await ana.post('/website', { ...SITE, published: '' });
        const preview = await ana.get('/w/ana-and-luis');
        assert.equal(preview.status, 200);
        assert.match(textOf(preview.body), /not published yet/);
        assert.match(preview.headers.get('cache-control') ?? '', /no-store/, 'Back after sign-out cannot show it');
        assert.equal((await other.get('/w/ana-and-luis')).status, 404);
        await ana.post('/website', SITE);
    });

    it('an archived wedding’s site is no longer public', async () => {
        await q(`UPDATE weddings SET archived_at = NOW() WHERE id = $1;`, [weddingId]);
        assert.equal((await new TestClient(app.baseUrl).get('/w/ana-and-luis')).status, 404);
        await q(`UPDATE weddings SET archived_at = NULL WHERE id = $1;`, [weddingId]);
    });
});
