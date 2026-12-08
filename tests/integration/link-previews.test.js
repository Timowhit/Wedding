import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

/** Every Open Graph and Twitter card tag on a page, as [property, content] pairs. */
const previewTags = (html) =>
    [...html.matchAll(/<meta (?:property|name)="((?:og|twitter):[^"]+)" content="([^"]*)">/g)].map((m) => [m[1], m[2]]);
const tag = (html, property) => previewTags(html).find(([name]) => name === property)?.[1];

describe('link previews (CLD-041)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        await q(`UPDATE weddings SET name = 'Zuzanna & Bartholomew', wedding_date = '2027-06-12' WHERE id = $1;`, [
            weddingId
        ]);
    });
    after(() => app?.close());

    it('public marketing pages get the product card, with absolute addresses', async () => {
        const visitor = new TestClient(app.baseUrl);
        for (const path of ['/', '/register', '/start', '/login', '/try', '/privacy', '/terms']) {
            const page = (await visitor.get(path)).body;
            assert.equal(tag(page, 'og:site_name'), 'Forever Planner', path);
            assert.ok(tag(page, 'og:title'), `${path}: a title`);
            assert.equal(tag(page, 'og:description'), page.match(/<meta name="description" content="([^"]*)">/)[1]);
            assert.match(tag(page, 'og:image'), /^https?:\/\/[^/]+\/images\/og-card\.png$/, path);
            assert.equal(
                tag(page, 'og:url'),
                tag(page, 'og:image').replace('/images/og-card.png', path === '/' ? '/' : path)
            );
            assert.equal(tag(page, 'twitter:card'), 'summary_large_image');
        }
    });

    it('wedding links get a neutral card: never names, the date or a photo', async () => {
        await ana.post('/website', {
            slug: 'zuzanna-and-bartholomew',
            headline: 'Zuzanna & Bartholomew are getting married',
            welcome: 'Join us at Hill House.',
            venue_name: 'Hill House',
            venue_address: '12 Orchard Lane',
            published: 'on'
        });
        const rsvpToken = randomBytes(32).toString('base64url');
        await q(`INSERT INTO guests (wedding_id, name, rsvp_token) VALUES ($1, 'Maria Lopez', $2);`, [
            weddingId,
            rsvpToken
        ]);
        await ana.get('/settings');
        await ana.post('/settings/invites', { email: '', role: 'viewer' });
        const inviteToken = (await q(`SELECT token FROM wedding_invites WHERE wedding_id = $1;`, [weddingId])).rows[0]
            .token;

        const visitor = new TestClient(app.baseUrl);
        const links = ['/w/zuzanna-and-bartholomew', `/rsvp/${rsvpToken}`, `/invite/${inviteToken}`];
        for (const link of links) {
            const page = await visitor.get(link);
            assert.equal(page.status, 200, link);
            assert.match(page.body, /Zuzanna/, `${link}: the page itself still shows the couple`);
            const tags = previewTags(page.body);
            assert.equal(tag(page.body, 'og:title'), 'You’re invited', link);
            assert.equal(tag(page.body, 'og:description'), 'Open the link to see the details.', link);
            assert.deepEqual(
                tags.filter(([name]) => name === 'og:image').map(([, url]) => url.replace(/^https?:\/\/[^/]+/, '')),
                ['/images/og-invite.png'],
                `${link}: one neutral image, so apps never pick a photo off the page`
            );
            const shown = tags.map(([, content]) => content).join(' ');
            assert.doesNotMatch(shown, /Zuzanna|Bartholomew|Maria|Ana|Hill House|2027|June|12\/06|06\/12/, link);
            assert.doesNotMatch(shown, new RegExp(`${rsvpToken}|${inviteToken}|zuzanna`), `${link}: no link token`);
            assert.equal(tag(page.body, 'og:url'), undefined, `${link}: the address is not repeated`);
            assert.doesNotMatch(page.body, /<meta name="description"/, `${link}: no search description`);
        }
    });

    it('the neutral card is in the visitor’s language', async () => {
        const visitor = new TestClient(app.baseUrl);
        await visitor.get('/');
        await visitor.post('/language', { language: 'es', return_to: '/' });
        const page = (await visitor.get('/w/zuzanna-and-bartholomew')).body;
        assert.equal(tag(page, 'og:title'), 'Tienes una invitación');
    });

    it('signed-in pages get no preview tags', async () => {
        assert.deepEqual(previewTags((await ana.get('/guests')).body), []);
    });
});
