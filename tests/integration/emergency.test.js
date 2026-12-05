import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('emergency information on the event day', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let flo;
    let outsider;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const FORM = {
        venue_contact: 'Rosa, site manager',
        venue_phone: '+1 (555) 010-2030',
        venue_address: '1 Orchard Lane',
        hospital_name: 'St. Mary Hospital',
        hospital_phone: '555 010 9999',
        hospital_address: '200 Main St',
        notes: 'First-aid kit behind the bar'
    };

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        const bloom = (
            await one(
                `INSERT INTO vendors (wedding_id, name, category, phone, status) VALUES ($1, 'Bloom', 'Florist', '555-0101', 'Booked') RETURNING id;`,
                [weddingId]
            )
        ).id;
        await q(
            `INSERT INTO vendors (wedding_id, name, category, phone, status) VALUES
                ($1, 'Snap Studio', 'Photographer', '555-0202', 'Booked'),
                ($1, 'Maybe Cakes', 'Cake', '555-0303', 'Contacted'),
                ($1, 'No Phone DJ', 'DJ / Band', NULL, 'Booked');`,
            [weddingId]
        );
        await q(`INSERT INTO schedule_items (wedding_id, starts_at, title) VALUES ($1, '15:00', 'Ceremony');`, [
            weddingId
        ]);
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, bloom]
        );
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        await flo.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('before anything is saved, editors get a link to add it and booked vendors with a phone are listed', async () => {
        const text = textOf((await ana.get('/schedule/day')).body);
        assert.match(text, /Emergency information/);
        assert.match(text, /Add the venue contact and nearest hospital/);
        assert.match(text, /Bloom Florist 555-0101/);
        assert.match(text, /Snap Studio Photographer 555-0202/);
        assert.doesNotMatch(text, /Maybe Cakes/, 'only booked vendors');
        assert.doesNotMatch(text, /No Phone DJ/, 'only vendors with a number');
    });

    it('an editor saves it; day-of mode and the schedule show it with tap-to-call links', async () => {
        const form = await ana.get('/schedule/emergency');
        assert.equal(form.status, 200);
        const saved = await ana.post('/schedule/emergency', FORM);
        assert.equal(saved.status, 302);
        assert.equal(saved.location, '/schedule/day');
        const day = await ana.get('/schedule/day');
        assert.match(textOf(day.body), /Emergency information saved\./);
        for (const page of [day, await ana.get('/schedule'), await ana.get('/schedule?print=1')]) {
            const text = textOf(page.body);
            assert.match(text, /Rosa, site manager/);
            assert.match(text, /St\. Mary Hospital/);
            assert.match(text, /First-aid kit behind the bar/);
            assert.match(page.body, /href="tel:\+15550102030"/);
            assert.match(page.body, /href="tel:5550109999"/);
        }
        assert.match(
            (await ana.get('/schedule?print=1')).body,
            /<details class="card emergency" open>/,
            'printed open'
        );
        assert.match(
            (await ana.get('/schedule/emergency')).body,
            /value="Rosa, site manager"/,
            'the form is filled in'
        );
        const logged = await one(
            `SELECT key FROM activity_log WHERE wedding_id = $1 ORDER BY created_at DESC LIMIT 1;`,
            [weddingId]
        );
        assert.equal(logged.key, 'emergency.saved');
    });

    it('saving again replaces it, and blank fields clear', async () => {
        await ana.post('/schedule/emergency', { ...FORM, notes: '', hospital_phone: '911' });
        const row = await one(`SELECT hospital_phone, notes FROM emergency_info WHERE wedding_id = $1;`, [weddingId]);
        assert.deepEqual(row, { hospital_phone: '911', notes: null });
        assert.equal(
            (await one(`SELECT COUNT(*)::int AS n FROM emergency_info WHERE wedding_id = $1;`, [weddingId])).n,
            1
        );
    });

    it('a mistake shows the form again with what was typed, and saves nothing', async () => {
        const bad = await ana.post('/schedule/emergency', { ...FORM, venue_phone: 'ask Rosa', notes: 'Kept <b>' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /aria-invalid="true"/);
        assert.match(bad.body, /value="ask Rosa"/);
        assert.match(bad.body, /Kept &lt;b&gt;/, 'escaped');
        const row = await one(`SELECT venue_phone FROM emergency_info WHERE wedding_id = $1;`, [weddingId]);
        assert.equal(row.venue_phone, FORM.venue_phone);
    });

    it('what people typed is escaped on the card', async () => {
        await ana.post('/schedule/emergency', { ...FORM, venue_contact: '<script>alert(1)</script>' });
        const body = (await ana.get('/schedule/day')).body;
        assert.doesNotMatch(body, /<script>alert/);
        assert.match(body, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
        await ana.post('/schedule/emergency', FORM);
    });

    it('viewers see the card but cannot edit it', async () => {
        const page = await viewer.get('/schedule/day');
        assert.match(textOf(page.body), /St\. Mary Hospital/);
        assert.doesNotMatch(page.body, /href="\/schedule\/emergency"/);
        assert.notEqual((await viewer.get('/schedule/emergency')).status, 200);
        await viewer.post('/schedule/emergency', { ...FORM, hospital_name: 'Changed' });
        assert.equal(
            (await one(`SELECT hospital_name FROM emergency_info WHERE wedding_id = $1;`, [weddingId])).hospital_name,
            FORM.hospital_name
        );
    });

    it('a vendor sees the venue and hospital, but not the other vendors’ numbers', async () => {
        const text = textOf((await flo.get('/schedule/day')).body);
        assert.match(text, /Rosa, site manager/);
        assert.match(text, /St\. Mary Hospital/);
        assert.doesNotMatch(text, /Snap Studio|555-0202/);
        assert.equal((await flo.get('/schedule/emergency')).status, 404);
        assert.equal((await flo.post('/schedule/emergency', FORM)).status, 404);
    });

    it('another wedding never sees or changes it', async () => {
        const page = await outsider.get('/schedule/day');
        assert.doesNotMatch(textOf(page.body), /St\. Mary Hospital|Rosa/);
        await outsider.post('/schedule/emergency', { ...FORM, hospital_name: 'Elsewhere' });
        assert.equal(
            (await one(`SELECT hospital_name FROM emergency_info WHERE wedding_id = $1;`, [weddingId])).hospital_name,
            FORM.hospital_name
        );
    });

    it('signed out, the form sends people to sign in', async () => {
        const { TestClient } = await import('../helpers/app.js');
        const anon = new TestClient(app.baseUrl);
        const response = await anon.get('/schedule/emergency');
        assert.equal(response.status, 302);
        assert.match(response.location, /^\/login/);
    });
});
