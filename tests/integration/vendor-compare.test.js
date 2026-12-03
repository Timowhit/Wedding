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

    it('accepting a proposal can book the vendor at its amount, so the budget counts it', async () => {
        const page = await ana.get(`/vendors/${bloom}`);
        assert.match(page.body, /class="proposal-accept"/, 'the box and Accept wrap together');
        assert.match(
            textOf(page.body),
            /Book this vendor at \$2,400\.00 for Full package/,
            'the box names the proposal'
        );
        await ana.post(`/proposals/${bloomQuote}/status`, { status: 'accepted', use_amount: 'on' });
        assert.equal(await total(bloom), 2400);
        assert.equal((await one(`SELECT status FROM vendors WHERE id = $1;`, [bloom])).status, 'Booked');
        assert.match(textOf((await ana.get(`/vendors/${bloom}`)).body), /booked at \$2,400\.00/);
    });

    it('with a total already set, the box says what it replaces and starts unticked', async () => {
        await q(`UPDATE vendor_proposals SET status = 'received' WHERE id = $1;`, [bloomQuote]);
        await q(`UPDATE vendors SET contract_total = 2000 WHERE id = $1;`, [bloom]);
        const page = await ana.get(`/vendors/${bloom}`);
        assert.match(textOf(page.body), /replaces \$2,000\.00/);
        assert.doesNotMatch(page.body, /name="use_amount" checked/);
    });

    it('a proposal without an amount offers no box and changes no total', async () => {
        const plain = (
            await one(
                `INSERT INTO vendor_proposals (wedding_id, vendor_id, title) VALUES ($1, $2, 'Ideas only') RETURNING id;`,
                [weddingId, petal]
            )
        ).id;
        await ana.post(`/proposals/${plain}/status`, { status: 'accepted', use_amount: 'on' });
        const row = await one(`SELECT contract_total, status FROM vendors WHERE id = $1;`, [petal]);
        assert.equal(row.contract_total, null);
        assert.notEqual(row.status, 'Booked');
    });

    it('viewers cannot accept or book; vendors cannot compare; “Other” is not offered', async () => {
        await q(`UPDATE vendor_proposals SET status = 'received' WHERE id = $1;`, [bloomQuote]);
        await viewer.post(`/proposals/${bloomQuote}/status`, { status: 'accepted', use_amount: 'on' });
        assert.equal(await total(bloom), 2000);
        const van = await registeredClient(app.baseUrl, 'Van', 'van@example.com');
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'van@example.com';`,
            [weddingId, bloom]
        );
        await van.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        assert.equal((await van.get('/vendors/compare?category=Florist')).status, 404);
        await q(`INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'A', 'Other'), ($1, 'B', 'Other');`, [
            weddingId
        ]);
        assert.doesNotMatch((await ana.get('/vendors')).body, /compare\?category=Other/);
    });

    it('accepting without ticking it leaves the contract total alone', async () => {
        await q(`UPDATE vendors SET contract_total = 2000 WHERE id = $1;`, [bloom]);
        await q(`UPDATE vendor_proposals SET status = 'received' WHERE id = $1;`, [bloomQuote]);
        await ana.post(`/proposals/${bloomQuote}/status`, { status: 'accepted' });
        assert.equal(await total(bloom), 2000);
    });

    it('declining never touches the total; other weddings see only their own vendors', async () => {
        await ana.post(`/proposals/${bloomQuote}/status`, { status: 'declined', use_amount: 'on' });
        assert.equal(await total(bloom), 2000);
        await outsider.get('/');
        assert.equal((await outsider.get('/vendors/compare?category=Florist')).status, 200);
        assert.doesNotMatch(textOf((await outsider.get('/vendors/compare?category=Florist')).body), /Bloom/);
    });
});
