import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('a vendor confirms their own times (REQ-118)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let flo;
    let vik;
    let weddingId;
    let bloom;
    let band;
    let flowers;
    let soundcheck;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const confirmedAt = async (id = flowers) =>
        (await one('SELECT vendor_confirmed_at AS at FROM schedule_items WHERE id = $1;', [id])).at;
    const confirm = (client, id = flowers, fields = {}) =>
        client.post(`/schedule/${id}/confirm`, { confirmed: '1', starts_at: '14:00', ends_at: '15:30', ...fields });
    const edit = (fields = {}) =>
        ana.post(`/schedule/${flowers}/edit`, {
            phase: 'setup',
            starts_at: '14:00',
            ends_at: '15:30',
            title: 'Flowers set up',
            location: 'Garden',
            vendor_id: bloom,
            contact: '',
            notes: '',
            contingency: '',
            ...fields
        });

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        const vendor = async (name) =>
            (await one('INSERT INTO vendors (wedding_id, name) VALUES ($1, $2) RETURNING id;', [weddingId, name])).id;
        bloom = await vendor('Bloom');
        band = await vendor('The Tides');
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, bloom]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        for (const client of [flo, vik])
            await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    beforeEach(async () => {
        await q('DELETE FROM schedule_items;');
        const item = async (start, end, title, vendorId) =>
            (
                await one(
                    `INSERT INTO schedule_items (wedding_id, phase, starts_at, ends_at, title, location, vendor_id)
                     VALUES ($1, 'setup', $2, $3, $4, 'Garden', $5) RETURNING id;`,
                    [weddingId, start, end, title, vendorId]
                )
            ).id;
        flowers = await item('14:00', '15:30', 'Flowers set up', bloom);
        soundcheck = await item('19:00', null, 'Band soundcheck', band);
        await item('12:00', null, 'Family lunch', null);
    });
    after(() => app?.close());

    it('their home lists only their own times; confirming shows the team who can rely on it', async () => {
        const home = (await flo.get('/')).body;
        assert.match(home, /Flowers set up/);
        assert.doesNotMatch(home, /Band soundcheck|Family lunch/);
        const before = (await ana.get('/schedule')).body;
        assert.equal(before.match(/Vendor has not confirmed/g).length, 1, 'only for a vendor with an account');

        assert.equal((await confirm(flo)).location, '/');
        assert.ok(await confirmedAt());
        assert.match((await flo.get('/')).body, /You confirmed/);
        assert.match((await ana.get('/schedule')).body, /Vendor confirmed /);
        assert.match((await ana.get('/activity')).body, /Flowers set up.* confirmed by the vendor/);

        assert.equal((await confirm(flo, flowers, { confirmed: '0', return_to: '/schedule' })).location, '/schedule');
        assert.equal(await confirmedAt(), null);
    });

    it('confirming twice keeps the first time', async () => {
        await confirm(flo);
        const first = await confirmedAt();
        await confirm(flo);
        assert.deepEqual(await confirmedAt(), first);
    });

    it('a time that changed after the page was loaded is not confirmed', async () => {
        await edit({ starts_at: '13:00' });
        const response = await confirm(flo);
        assert.equal(response.status, 302);
        assert.match((await flo.get('/')).body, /This time has changed/);
        assert.equal(await confirmedAt(), null);
        await confirm(flo, flowers, { starts_at: '13:00' });
        assert.ok(await confirmedAt());
    });

    it('a new time, place or vendor drops the confirmation; other edits keep it', async () => {
        for (const change of [{ starts_at: '14:30' }, { ends_at: '' }, { location: 'Terrace' }, { vendor_id: band }]) {
            await edit();
            await confirm(flo);
            assert.ok(await confirmedAt(), 'confirmed first');
            assert.equal((await edit(change)).status, 302);
            assert.equal(await confirmedAt(), null, JSON.stringify(change));
        }
        await edit();
        await confirm(flo);
        await edit({ notes: 'Use the side door', title: 'Flowers and arch' });
        assert.ok(await confirmedAt());
    });

    it('only the vendor of the item can confirm it', async () => {
        assert.equal((await confirm(flo, soundcheck, { starts_at: '19:00', ends_at: '' })).status, 404);
        assert.equal((await confirm(flo, 'not-an-id')).status, 404);
        for (const client of [ana, vik]) assert.equal((await confirm(client)).status, 404);
        assert.equal(await confirmedAt(), null);
        assert.equal(await confirmedAt(soundcheck), null);
        assert.equal((await ana.get('/schedule')).body.includes('/confirm"'), false);
    });

    it('a vendor does not see whether others confirmed', async () => {
        await q('UPDATE schedule_items SET vendor_confirmed_at = NOW() WHERE id = $1;', [soundcheck]);
        assert.doesNotMatch((await flo.get('/schedule')).body, /Vendor confirmed|has not confirmed/);
    });
});
