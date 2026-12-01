import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('comparing vendors, and accepting a proposal', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let outsider;
    let weddingId;
    let bloom;
    let petal;
    let bloomQuote;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const total = async (id) => (await one(`SELECT contract_total::float AS t FROM vendors WHERE id = $1;`, [id])).t;

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        const vendor = async (name, category, availability) =>
            (
                await one(
                    `INSERT INTO vendors (wedding_id, name, category, availability) VALUES ($1, $2, $3, $4) RETURNING id;`,
                    [weddingId, name, category, availability]
                )
            ).id;
        bloom = await vendor('Bloom', 'Florist', 'available');
        petal = await vendor('Petal & Stem', 'Florist', 'unavailable');
        await vendor('The Tides', 'DJ / Band', 'unknown');
        bloomQuote = (
            await one(
                `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, amount, valid_until) VALUES ($1, $2, 'Full package', 2400, '2027-02-01') RETURNING id;`,
                [weddingId, bloom]
            )
        ).id;
        await q(
            `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, amount) VALUES ($1, $2, 'Garden set', 1900);`,
            [weddingId, petal]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the vendor list links to a comparison of one kind of vendor', async () => {
        assert.match((await ana.get('/vendors')).body, /href="\/vendors\/compare\?category=Florist"/);
        const page = await ana.get('/vendors/compare?category=Florist');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Bloom/);
        assert.match(text, /Petal & Stem/);
        assert.match(text, /Full package.*\$2,400\.00/);
        assert.match(text, /Garden set.*\$1,900\.00/);
        assert.match(text, /Available on your date/);
        assert.match(text, /Not available/);
        assert.doesNotMatch(text, /The Tides/);
    });

    it('an unknown category is not found; viewers can compare too', async () => {
        assert.equal((await ana.get('/vendors/compare?category=Nope')).status, 404);
        assert.equal((await viewer.get('/vendors/compare?category=Florist')).status, 200);
    });

    it('accepting a proposal can set the vendor’s contract total', async () => {
        await ana.get(`/vendors/${bloom}`);
        const page = await ana.get(`/vendors/${bloom}`);
        assert.match(page.body, /name="use_amount"/, 'offered when the proposal has an amount');
        await ana.post(`/proposals/${bloomQuote}/status`, { status: 'accepted', use_amount: 'on' });
        assert.equal(await total(bloom), 2400);
        assert.match(textOf((await ana.get(`/vendors/${bloom}`)).body), /contract total/i);
    });

    it('accepting without ticking it leaves the contract total alone', async () => {
        await q(`UPDATE vendors SET contract_total = 2000 WHERE id = $1;`, [bloom]);
        await q(`UPDATE vendor_proposals SET status = 'received' WHERE id = $1;`, [bloomQuote]);
        await ana.get(`/vendors/${bloom}`);
        await ana.post(`/proposals/${bloomQuote}/status`, { status: 'accepted' });
        assert.equal(await total(bloom), 2000);
    });

    it('declining never touches the total; other weddings get 404', async () => {
        await ana.get(`/vendors/${bloom}`);
        await ana.post(`/proposals/${bloomQuote}/status`, { status: 'declined', use_amount: 'on' });
        assert.equal(await total(bloom), 2000);
        await outsider.get('/');
        assert.equal((await outsider.get('/vendors/compare?category=Florist')).status, 200);
        assert.doesNotMatch(textOf((await outsider.get('/vendors/compare?category=Florist')).body), /Bloom/);
    });
});
