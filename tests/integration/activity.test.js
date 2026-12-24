import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { ACTIVITY_PAGE_SIZE } from '../../src/constants.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('activity log: who changed what in a wedding, and when', { skip: skipWithoutDb }, () => {
    let app;
    let ana; // owner
    let vik; // viewer
    let flo; // vendor
    let oli; // another wedding
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const count = async () =>
        Number((await one(`SELECT COUNT(*) AS n FROM activity_log WHERE wedding_id = $1;`, [weddingId])).n);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        oli = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';
             INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'Flo Flowers', 'Flowers');
             INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id)
             SELECT $1, u.id, 'vendor', v.id FROM users u, vendors v WHERE u.email = 'flo@example.com' AND v.name = 'Flo Flowers';`.replaceAll(
                '$1',
                `'${weddingId}'`
            )
        );
        for (const client of [vik, flo])
            await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('changes to the wedding are listed newest first, with who made them', async () => {
        assert.equal((await ana.post('/guests', { name: 'Bea Lopez', rsvp: 'Pending' })).status, 302);
        assert.equal(
            (await ana.post('/budget/expenses', { name: 'Cake tasting', category: 'Catering', amount: '40' })).status,
            302
        );
        const page = await ana.get('/activity');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Budget Added “Cake tasting”\. Ana/);
        assert.match(text, /Guests Bea Lopez added\. Ana/);
        assert.ok(text.indexOf('Cake tasting') < text.indexOf('Bea Lopez'), 'newest first');
        assert.match((await ana.get('/')).body, /href="\/activity"/, 'linked from the menu');
    });

    it('a failed form and personal pages are not logged', async () => {
        const before = await count();
        assert.equal((await ana.post('/guests', { name: '', rsvp: 'Pending' })).status, 400);
        await ana.post('/settings/profile', { name: 'Ana María', email: 'ana@example.com', language: 'en' });
        await ana.post('/checklist/template', { name: 'My list' });
        assert.equal(await count(), before);
    });

    it('viewers can read the log; vendors and other weddings cannot', async () => {
        assert.match(textOf((await vik.get('/activity')).body), /Bea Lopez/);
        assert.equal((await flo.get('/activity')).status, 404);
        assert.doesNotMatch(textOf((await oli.get('/activity')).body), /Bea Lopez/);
    });

    it('long logs are shown a page at a time', async () => {
        await q(
            `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars, created_at)
             SELECT $1, NULL, 'Old helper', 'guests.added', jsonb_build_object('name', 'Guest ' || n),
                    NOW() - (n || ' days')::interval
             FROM generate_series(1, 120) AS n;`,
            [weddingId]
        );
        const first = await ana.get('/activity');
        const older = first.body.match(/href="(\/activity\?before=[^"]+)"/);
        assert.ok(older, 'an "older" link');
        assert.doesNotMatch(textOf(first.body), /Guest 120 added/);
        const second = textOf((await ana.get(older[1].replace(/&amp;/g, '&'))).body);
        assert.match(second, /Guest 120 added/);
        assert.match(second, /Old helper/, 'a name kept from when it happened');
        assert.equal((await ana.get('/activity?before=nonsense')).status, 200);
    });

    it('entries with the same time are never dropped between pages, and an old-style link still works (CLD-011)', async () => {
        await q(`DELETE FROM activity_log WHERE wedding_id = $1;`, [weddingId]);
        await q(
            `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars, created_at)
             SELECT $1, NULL, 'Twin', 'guests.added', jsonb_build_object('name', 'Same ' || n),
                    TIMESTAMPTZ '2026-06-01 12:00:00+00'
             FROM generate_series(1, 150) AS n;`,
            [weddingId]
        );
        const seen = new Set();
        let path = '/activity';
        for (let pages = 0; path && pages < 5; pages += 1) {
            const body = (await ana.get(path)).body;
            for (const m of textOf(body).matchAll(/Same (\d+) added/g)) seen.add(m[1]);
            path = body.match(/href="(\/activity\?before=[^"]+)"/)?.[1].replace(/&amp;/g, '&') ?? null;
        }
        assert.equal(seen.size, 150, 'every entry on some page (a page holds 100)');
        const oldStyle = await ana.get(`/activity?before=${encodeURIComponent('2026-06-02T00:00:00Z')}`);
        assert.equal(oldStyle.status, 200);
        assert.match(textOf(oldStyle.body), /Same \d+ added/);
    });

    it('an entry whose message or section no longer exists still shows, as a plain change', async () => {
        await q(
            `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars)
             VALUES ($1, NULL, 'Ana', 'oldsection.thing', '{}'), ($1, NULL, 'Ana', 'guests.renamedLater', '{}');`,
            [weddingId]
        );
        const page = await ana.get('/activity');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.doesNotMatch(text, /oldsection|renamedLater/);
        assert.match(text, /Other Something was changed\. Ana/);
        assert.match(text, /Guests Something was changed\. Ana/);
    });

    it('removals name what was removed, and the log never talks to the reader (CLD-011)', async () => {
        await ana.post('/guests', { name: 'Carl Diaz', rsvp: 'Pending' });
        const guest = await one(`SELECT id FROM guests WHERE wedding_id = $1 AND name = 'Carl Diaz';`, [weddingId]);
        const removed = await ana.post(`/guests/${guest.id}/delete`, {});
        assert.equal(removed.status, 302);
        // The person who removed him still sees the usual message.
        assert.match(textOf((await ana.get(removed.location)).body), /Guest removed\./);
        await q(
            `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars)
             VALUES ($1, NULL, 'Ana', 'guests.removed', '{}'),
                    ($1, NULL, 'Ana', 'wrapup.ratingSaved', '{"name": "Flo Flowers"}');`,
            [weddingId]
        );
        const text = textOf((await vik.get('/activity')).body);
        assert.match(text, /Guests Carl Diaz removed from the guest list\. Ana/);
        assert.match(text, /Guests Guest removed\. Ana/, 'an entry logged before names were kept reads as before');
        assert.match(text, /Flo Flowers rated\. Ana/);
        assert.doesNotMatch(text, /your rating/i);
    });

    it('removed payments, tables, colours and fields are named in the log too (CLD-011)', async () => {
        const payment = await one(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, amount, due_date)
             SELECT $1, id, 120, '2027-05-01' FROM vendors WHERE wedding_id = $1 AND name = 'Flo Flowers' RETURNING id;`,
            [weddingId]
        );
        const table = await one(
            `INSERT INTO seating_tables (wedding_id, name, seats) VALUES ($1, 'Rose table', 8) RETURNING id;`,
            [weddingId]
        );
        const colour = await one(
            `INSERT INTO wedding_colors (wedding_id, hex, name) VALUES ($1, '#aabbcc', 'Sage') RETURNING id;`,
            [weddingId]
        );
        const field = await one(
            `INSERT INTO custom_fields (wedding_id, entity, label, type) VALUES ($1, 'guest', 'Shirt size', 'text') RETURNING id;`,
            [weddingId]
        );
        for (const path of [
            `/payments/${payment.id}/delete`,
            `/seating/tables/${table.id}/delete`,
            `/colors/${colour.id}/delete`,
            `/fields/${field.id}/delete`
        ])
            assert.equal((await ana.post(path, {})).status, 302, path);
        const text = textOf((await ana.get('/activity')).body);
        assert.match(text, /Payment to Flo Flowers deleted\. Ana/);
        assert.match(text, /Table “Rose table” deleted\./);
        assert.match(text, /Colour Sage removed\. Ana/);
        assert.match(text, /Field Shirt size deleted, with its values\. Ana/);
        // A second delete of the same rows finds nothing and logs nothing.
        const before = await count();
        assert.equal((await ana.post(`/seating/tables/${table.id}/delete`, {})).status, 404);
        assert.equal((await ana.post(`/fields/${field.id}/delete`, {})).status, 404);
        assert.equal(await count(), before);
    });

    it('removed inspiration photos are named by their description when they have one (CLD-011)', async () => {
        const described = await one(
            `INSERT INTO inspiration_photos (wedding_id, photo_id, thumb_url, full_url, alt_desc)
             VALUES ($1, 'ph-1', 'https://images.unsplash.com/t1', 'https://images.unsplash.com/f1', 'Peonies on a long table')
             RETURNING id;`,
            [weddingId]
        );
        const bare = await one(
            `INSERT INTO inspiration_photos (wedding_id, photo_id, thumb_url, full_url)
             VALUES ($1, 'ph-2', 'https://images.unsplash.com/t2', 'https://images.unsplash.com/f2') RETURNING id;`,
            [weddingId]
        );
        assert.equal((await ana.post(`/inspiration/${described.id}/delete`, {})).status, 302);
        assert.equal((await ana.post(`/inspiration/${bare.id}/delete`, {})).status, 302);
        const text = textOf((await ana.get('/activity')).body);
        assert.match(text, /Inspiration photo “Peonies on a long table” removed\. Ana/);
        assert.match(text, /Photo removed\. Ana/, 'a photo with no description keeps the plain message');
        const before = await count();
        assert.equal((await ana.post(`/inspiration/${described.id}/delete`, {})).status, 404);
        assert.equal(await count(), before);
    });

    it('a removal of something already gone, or in another wedding, is still refused', async () => {
        const before = await count();
        const missing = await ana.post('/guests/00000000-0000-4000-8000-000000000000/delete', {});
        assert.equal(missing.status, 404);
        assert.equal(await count(), before);
    });

    it('someone who cannot see invoices still gets full pages, never an empty one with "Older"', async () => {
        // A page's worth of invoice entries newer than everything else (CLD-036): left out after
        // the query, they used to leave the viewer an empty first page.
        await q(
            `INSERT INTO activity_log (wedding_id, user_id, actor_name, key, vars, created_at)
             SELECT $1, NULL, 'Ana', 'invoices.created', jsonb_build_object('number', n), NOW() + (n || ' seconds')::interval
             FROM generate_series(1, $2::int) AS n;`,
            [weddingId, ACTIVITY_PAGE_SIZE + 5]
        );
        // Invoices belong to planner weddings: there the owner sees them and a viewer does not.
        await q('UPDATE weddings SET planner_managed = true WHERE id = $1;', [weddingId]);
        const viewerPage = await vik.get('/activity');
        assert.equal(viewerPage.status, 200);
        const entries = viewerPage.body.match(/<li class="activity">/g) ?? [];
        assert.equal(entries.length, ACTIVITY_PAGE_SIZE, 'a full page of what the viewer may see');
        assert.doesNotMatch(textOf(viewerPage.body), /Invoice \d+ created/);
        const ownerPage = await ana.get('/activity');
        assert.equal((ownerPage.body.match(/<li class="activity">/g) ?? []).length, ACTIVITY_PAGE_SIZE);
        assert.match(textOf(ownerPage.body), /Invoice 105 created/);
        await q(`DELETE FROM activity_log WHERE key = 'invoices.created';`);
        await q('UPDATE weddings SET planner_managed = false WHERE id = $1;', [weddingId]);
    });

    it('a “before” value the database would reject is ignored', async () => {
        for (const before of ['1', '2026', 'foo 1', 'Thu Dec 03 2026 10:00:00 GMT+0000']) {
            assert.equal((await ana.get(`/activity?before=${encodeURIComponent(before)}`)).status, 200, before);
        }
    });
});
