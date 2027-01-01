import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';

describe('a payment plan from the contract (REQ-116)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let vik;
    let flo;
    let oli;
    let weddingId;
    let vendorId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const payments = async () =>
        (
            await q(
                `SELECT label, amount, due_date::text AS due FROM vendor_payments WHERE vendor_id = $1 ORDER BY created_at, id;`,
                [vendorId]
            )
        ).rows.map((row) => `${row.label}|${row.amount}|${row.due}`);
    const plan = (fields = {}, client = ana) =>
        client.post(`/vendors/${vendorId}/payments/plan`, {
            deposit: '25',
            deposit_kind: 'percent',
            deposit_due: '2030-01-15',
            final_days: '30',
            ...fields
        });
    const weddingOn = (date) => q('UPDATE weddings SET wedding_date = $2 WHERE id = $1;', [weddingId, date]);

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
        vendorId = (
            await one(
                `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Bloom & Co', 'Florist', 'Booked') RETURNING id;`,
                [weddingId]
            )
        ).id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, vendorId]
        );
        for (const client of [vik, flo])
            await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    beforeEach(async () => {
        await q('DELETE FROM vendor_payments;');
        await q('DELETE FROM money_changes;');
        await q(`UPDATE vendors SET contract_total = 1000.01, status = 'Booked' WHERE id = $1;`, [vendorId]);
        await weddingOn('2030-06-15');
    });
    after(() => app?.close());

    it('adds the deposit and the rest, counted back from the wedding, and records both', async () => {
        const response = await plan();
        assert.equal(response.status, 302);
        assert.deepEqual(await payments(), ['Deposit|250.00|2030-01-15', 'Final payment|750.01|2030-05-16']);
        const { rows } = await q(
            `SELECT name, new_amount, actor_name FROM money_changes WHERE vendor_id = $1 ORDER BY created_at, id;`,
            [vendorId]
        );
        assert.deepEqual(
            rows.map((row) => Object.values(row).join('|')),
            ['Deposit|250.00|Ana', 'Final payment|750.01|Ana']
        );
    });

    it('sent twice, even at the same moment, the contract is only scheduled once', async () => {
        await Promise.all([plan(), plan()]);
        assert.equal((await payments()).length, 2);
        const again = await plan();
        assert.equal(again.status, 302);
        assert.match((await ana.get(`/vendors/${vendorId}`)).body, /is already scheduled/);
        assert.equal((await payments()).length, 2);
    });

    it('plans only what is left, without a deposit when none is given', async () => {
        await ana.post(`/vendors/${vendorId}/payments`, { label: 'Retainer', amount: '200' });
        await plan({ deposit: '', final_days: '0' });
        assert.deepEqual(await payments(), ['Retainer|200.00|null', 'Final payment|800.01|2030-06-15']);
    });

    it('a deposit larger than what is left comes back with the typed values', async () => {
        const response = await plan({ deposit: '1000.01', deposit_kind: 'amount' });
        assert.equal(response.status, 400);
        assert.match(response.body, /The deposit must be less than/);
        assert.match(response.body, /id="payment-plan" open/);
        assert.match(response.body, /id="plan-deposit"[^>]*value="1000.01"/);
        assert.match(response.body, /<option value="amount" selected>/);
        assert.equal((await plan({ final_days: '999' })).status, 400);
        assert.deepEqual(await payments(), []);
    });

    it('a final payment never falls in the past, and has no date without a wedding date', async () => {
        await weddingOn(todayIso());
        await plan({ deposit: '' });
        assert.deepEqual(await payments(), [`Final payment|1000.01|${todayIso()}`]);
        await q('DELETE FROM vendor_payments;');
        await weddingOn(null);
        assert.match((await ana.get(`/vendors/${vendorId}`)).body, /Add a wedding date first/);
        await plan({ deposit: '' });
        assert.deepEqual(await payments(), ['Final payment|1000.01|null']);
    });

    it('is offered only while a contract has something unscheduled', async () => {
        const offered = async () => /id="payment-plan"/.test((await ana.get(`/vendors/${vendorId}`)).body);
        assert.equal(await offered(), true);
        await plan();
        assert.equal(await offered(), false);
        await q('DELETE FROM vendor_payments;');
        await q(`UPDATE vendors SET status = 'Declined' WHERE id = $1;`, [vendorId]);
        assert.equal(await offered(), false);
        await q(`UPDATE vendors SET contract_total = NULL, status = 'Booked' WHERE id = $1;`, [vendorId]);
        assert.equal(await offered(), false);
        await plan();
        assert.deepEqual(await payments(), []);
    });

    it('viewers, the vendor itself and other weddings cannot plan payments', async () => {
        for (const client of [vik, flo]) {
            await plan({}, client);
            assert.doesNotMatch((await client.get(`/vendors/${vendorId}`)).body, /id="payment-plan"/);
        }
        assert.equal((await plan({}, oli)).status, 404);
        assert.equal((await ana.post('/vendors/not-an-id/payments/plan', {})).status, 404);
        assert.deepEqual(await payments(), []);
    });
});
