import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// CLD-074: the couple's progress strip on a planner wedding's home.

const PASSWORD = 'correct horse battery';
const FUTURE_DATE = `${new Date().getUTCFullYear() + 2}-06-14`;

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');
/** The strip's text only, or null when the page has none. */
const stripOf = (html) => {
    const match = html.match(/<section class="card milestones"[\s\S]*?<\/section>/);
    return match ? textOf(match[0]) : null;
};

describe("couple's progress strip (CLD-074)", { skip: skipWithoutDb }, () => {
    let app;
    let pat; // planner
    let cora; // client of Pat's wedding
    let weddingId;
    let otherWeddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    before(async () => {
        app = await startTestApp();
        pat = new TestClient(app.baseUrl);
        await pat.get('/register?as=planner');
        await pat.post('/register', {
            as: 'planner',
            name: 'Pat',
            email: 'pat@example.com',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        await pat.get('/planner');
        await pat.post('/planner/weddings', { name: 'Other couple', wedding_date: FUTURE_DATE });
        otherWeddingId = (await one(`SELECT id FROM weddings WHERE name = 'Other couple';`)).id;
        await pat.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: FUTURE_DATE });
        weddingId = (await one(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).id;
        await pat.get('/planner');
        await pat.post(`/planner/weddings/${weddingId}/open`);
        await pat.get('/settings');
        await pat.post('/settings/invites', { email: '', role: 'client' });
        const token = (await pat.get('/settings')).body.match(/\/invite\/([0-9a-f-]{36})/)[1];
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await cora.get(`/invite/${token}`);
        await cora.post(`/invite/${token}/accept`);

        // Another wedding of the same planner, finished in every respect: none of it may count.
        const done = await one(
            `INSERT INTO vendors (wedding_id, name, category, status, contract_total)
             VALUES ($1, 'Other florist', 'Florist', 'Booked', 100) RETURNING id;`,
            [otherWeddingId]
        );
        await q(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, amount, paid_on) VALUES ($1, $2, 100, '2025-01-01');`,
            [otherWeddingId, done.id]
        );
        await q(`INSERT INTO decisions (wedding_id, title, status) VALUES ($1, 'Other question', 'approved');`, [
            otherWeddingId
        ]);
        await q(`INSERT INTO guests (wedding_id, name, rsvp) VALUES ($1, 'Other guest', 'Confirmed');`, [
            otherWeddingId
        ]);
        await q(`INSERT INTO schedule_items (wedding_id, starts_at, title) VALUES ($1, '15:00', 'Other ceremony');`, [
            otherWeddingId
        ]);
    });
    after(() => app?.close());

    it('a new client wedding shows four milestones, none started, to the couple and the planner', async () => {
        const strip = stripOf((await cora.get('/')).body);
        assert.ok(strip, 'the couple see the strip');
        assert.match(strip, /Wedding progress/);
        assert.match(strip, /0 of 4 milestones reached/);
        assert.match(strip, /Vendors booked Not started No vendors added yet/);
        assert.match(strip, /Decisions made Not started No decisions asked yet/);
        assert.match(strip, /Vendor payments Not started Nothing to pay yet/);
        assert.match(strip, /Final details Not started Event-day schedule not started/);
        assert.equal(stripOf((await pat.get('/')).body), strip, 'the planner sees what the couple see');
    });

    it('each milestone follows the wedding’s own vendors, decisions, payments, guests and schedule', async () => {
        const florist = await one(
            `INSERT INTO vendors (wedding_id, name, category, status, contract_total)
             VALUES ($1, 'Florist', 'Florist', 'Booked', 1000) RETURNING id;`,
            [weddingId]
        );
        await q(`INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Band', 'Music', 'Contacted');`, [
            weddingId
        ]);
        await q(`INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'DJ', 'Music', 'Declined');`, [
            weddingId
        ]);
        await q(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, amount, paid_on) VALUES ($1, $2, 400, '2025-01-01');`,
            [weddingId, florist.id]
        );
        await q(
            `INSERT INTO decisions (wedding_id, title, status) VALUES ($1, 'Music', 'approved'), ($1, 'Menu', 'open');`,
            [weddingId]
        );
        await q(`INSERT INTO guests (wedding_id, name, rsvp) VALUES ($1, 'Ana', 'Confirmed'), ($1, 'Bo', 'Pending');`, [
            weddingId
        ]);

        const strip = stripOf((await cora.get('/')).body);
        assert.match(strip, /0 of 4 milestones reached/);
        assert.match(strip, /Vendors booked In progress 1 of 2 booked/, 'the declined DJ does not count');
        assert.match(strip, /Decisions made In progress 1 of 2 approved/);
        assert.match(strip, /Vendor payments In progress \$600\.00 still to pay/);
        assert.match(strip, /Final details In progress 1 guest still to answer/);
        assert.match((await cora.get('/')).body, /<a class="milestone__name" href="\/guests">Final details<\/a>/);

        await q(`UPDATE vendors SET status = 'Booked' WHERE wedding_id = $1 AND name = 'Band';`, [weddingId]);
        await q(`UPDATE decisions SET status = 'approved' WHERE wedding_id = $1;`, [weddingId]);
        await q(`UPDATE vendor_payments SET amount = 1000 WHERE vendor_id = $1;`, [florist.id]);
        await q(`UPDATE guests SET rsvp = 'Declined' WHERE wedding_id = $1 AND name = 'Bo';`, [weddingId]);
        const almost = stripOf((await cora.get('/')).body);
        assert.match(almost, /3 of 4 milestones reached/);
        assert.match(almost, /Vendors booked Done 2 of 2 booked/);
        assert.match(almost, /Vendor payments Done All paid/);
        assert.match(almost, /Final details In progress Event-day schedule not started/);

        await q(`INSERT INTO schedule_items (wedding_id, starts_at, title) VALUES ($1, '16:00', 'Ceremony');`, [
            weddingId
        ]);
        const all = stripOf((await cora.get('/')).body);
        assert.match(all, /4 of 4 milestones reached/);
        assert.match(all, /Final details Done Every guest has answered and the schedule is ready/);
    });

    it('is in the couple’s language', async () => {
        await q(`UPDATE users SET language = 'es' WHERE email = 'cora@example.com';`);
        try {
            const strip = stripOf((await cora.get('/')).body);
            assert.match(strip, /Progreso de la boda/);
            assert.match(strip, /4 de 4 etapas alcanzadas/);
            assert.match(strip, /Proveedores contratados Hecho/);
        } finally {
            await q(`UPDATE users SET language = 'en' WHERE email = 'cora@example.com';`);
        }
    });

    it('is gone once the wedding day has passed (the wrap-up card takes over)', async () => {
        await q(`UPDATE weddings SET wedding_date = '2020-05-01' WHERE id = $1;`, [weddingId]);
        try {
            assert.equal(stripOf((await cora.get('/')).body), null);
        } finally {
            await q(`UPDATE weddings SET wedding_date = $2 WHERE id = $1;`, [weddingId, FUTURE_DATE]);
        }
    });

    it("a couple's own wedding has no strip", async () => {
        const ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        assert.equal(stripOf((await ana.get('/')).body), null);
    });
});
