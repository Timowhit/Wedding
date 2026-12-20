import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

const inDays = (days) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const INN = {
    name: 'Orchard Inn',
    address: '1 Main St, Boulder',
    rooms: '10',
    booking_code: 'LOPEZ27',
    booking_url: 'https://orchardinn.example/book',
    book_by: inDays(5),
    notes: 'Breakfast included'
};

describe('hotel room blocks', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let outsider;
    let weddingId;
    let maria;
    let tom;
    const q = (sql, params) => app.pool.query(sql, params);
    const block = async (name) => (await q(`SELECT * FROM hotel_blocks WHERE name = $1;`, [name])).rows[0];
    const stayingAt = async (guestId) =>
        (await q(`SELECT hotel_block_id FROM guests WHERE id = $1;`, [guestId])).rows[0].hotel_block_id;

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        const guests = await q(
            `INSERT INTO guests (wedding_id, name) VALUES ($1, 'Maria Lopez'), ($1, 'Tom Reed') RETURNING id, name;`,
            [weddingId]
        );
        maria = guests.rows.find((g) => g.name === 'Maria Lopez').id;
        tom = guests.rows.find((g) => g.name === 'Tom Reed').id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('an editor adds a room block with its booking details', async () => {
        const page = await ana.get('/hotels');
        assert.equal(page.status, 200);
        assert.match(page.body, /href="\/hotels"/, 'in the menu');
        assert.equal((await ana.post('/hotels', INN)).location, '/hotels');
        const text = textOf((await ana.get('/hotels')).body);
        assert.match(text, /Orchard Inn/);
        assert.match(text, /10 rooms held/);
        assert.match(text, /LOPEZ27/);
        assert.match(text, /Book by/);
        assert.match((await ana.get('/hotels')).body, /href="https:\/\/orchardinn\.example\/book"/);
    });

    it('needs a name; rooms are a whole number; links must be web links', async () => {
        await ana.get('/hotels');
        assert.equal((await ana.post('/hotels', { ...INN, name: '' })).status, 400);
        assert.equal((await ana.post('/hotels', { ...INN, name: 'X', rooms: '2.5' })).status, 400);
        const bad = await ana.post('/hotels', { ...INN, name: 'Y', booking_url: 'javascript:alert(1)' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /value="Y"/);
    });

    it('guests are put in a block and taken out again; only this wedding’s guests', async () => {
        const inn = await block('Orchard Inn');
        await ana.get('/hotels');
        await ana.post(`/hotels/${inn.id}/guests`, { guest_id: maria });
        await ana.post(`/hotels/${inn.id}/guests`, { guest_id: tom });
        assert.equal(await stayingAt(maria), inn.id);
        assert.match(textOf((await ana.get('/hotels')).body), /2 guests staying/);
        await ana.post(`/hotels/${inn.id}/guests/${tom}/remove`, {});
        assert.equal(await stayingAt(tom), null);

        const foreign = (
            await q(
                `INSERT INTO guests (wedding_id, name) SELECT wm.wedding_id, 'Foreign' FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'oli@example.com' RETURNING id;`
            )
        ).rows[0].id;
        assert.equal((await ana.post(`/hotels/${inn.id}/guests`, { guest_id: foreign })).status, 404);
        assert.equal(await stayingAt(foreign), null);
    });

    it('the booking deadline is on the calendar and in the reminder email', async () => {
        const month = inDays(5).slice(0, 7);
        const calendar = textOf((await ana.get(`/calendar?month=${month}`)).body);
        assert.match(calendar, /Hotel/);
        assert.match(calendar, /Orchard Inn/);
        const { findReminderDigest } = await import('../../src/models/reminders.js');
        const anaId = (await q(`SELECT id FROM users WHERE email = 'ana@example.com';`)).rows[0].id;
        const [wedding] = await findReminderDigest(anaId, inDays(0));
        assert.deepEqual(
            wedding.hotels.map((h) => h.name),
            ['Orchard Inn']
        );
        const quiet = await findReminderDigest(anaId, inDays(0), { kinds: ['tasks'] });
        assert.equal(quiet.length, 0, 'not when hotel deadlines are switched off');
    });

    it('a block can be edited, keeping its guests', async () => {
        const inn = await block('Orchard Inn');
        await ana.get(`/hotels/${inn.id}/edit`);
        const form = await ana.get(`/hotels/${inn.id}/edit`);
        assert.match(form.body, /value="LOPEZ27"/);
        const saved = await ana.post(`/hotels/${inn.id}/edit`, { ...INN, booking_code: 'LOPEZ28', rooms: '12' });
        assert.equal(saved.location, '/hotels');
        const row = await block('Orchard Inn');
        assert.equal(row.booking_code, 'LOPEZ28');
        assert.equal(row.rooms, 12);
        assert.equal(await stayingAt(maria), inn.id, 'guests stay in the block');
        assert.equal((await ana.post(`/hotels/${inn.id}/edit`, { ...INN, name: '' })).status, 400);
        await outsider.get('/hotels');
        assert.equal((await outsider.get(`/hotels/${inn.id}/edit`)).status, 404);
    });

    it('taking a guest out only works from the hotel they are in', async () => {
        const inn = await block('Orchard Inn');
        await ana.get('/hotels');
        const wrong = await ana.post(`/hotels/00000000-0000-4000-8000-000000000000/guests/${maria}/remove`, {});
        assert.equal(wrong.status, 404);
        assert.equal(await stayingAt(maria), inn.id);
    });

    it('a passed deadline says so in words, not only in red', async () => {
        const inn = await block('Orchard Inn');
        await q(`UPDATE hotel_blocks SET book_by = '2020-01-01' WHERE id = $1;`, [inn.id]);
        assert.match(textOf((await ana.get('/hotels')).body), /passed/i);
        await q(`UPDATE hotel_blocks SET book_by = $2 WHERE id = $1;`, [inn.id, INN.book_by]);
    });

    it('says when more guests are placed than rooms are held (CLD-009)', async () => {
        const inn = await block('Orchard Inn');
        const { rooms } = inn;
        try {
            await q(`UPDATE hotel_blocks SET rooms = 1 WHERE id = $1;`, [inn.id]);
            await q(`UPDATE guests SET hotel_block_id = $2 WHERE id = ANY($1);`, [[maria, tom], inn.id]);
            assert.match(textOf((await ana.get('/hotels')).body), /More guests \(2\) than rooms held \(1\)\./);
            await q(`UPDATE hotel_blocks SET rooms = 2 WHERE id = $1;`, [inn.id]);
            assert.doesNotMatch(textOf((await ana.get('/hotels')).body), /More guests/, 'enough rooms');
            await q(`UPDATE hotel_blocks SET rooms = NULL WHERE id = $1;`, [inn.id]);
            assert.doesNotMatch(textOf((await ana.get('/hotels')).body), /More guests/, 'no room count, no warning');
        } finally {
            await q(`UPDATE hotel_blocks SET rooms = $2 WHERE id = $1;`, [inn.id, rooms]);
        }
    });

    it('the reminder email has a hotel line', async () => {
        const { buildReminderMessage } = await import('../../src/services/reminders.js');
        const message = buildReminderMessage(
            { id: 'x', email: 'a@example.com', language: 'en', account_type: 'couple' },
            [
                {
                    id: 'w',
                    name: 'Ana',
                    payments: [],
                    tasks: [],
                    decisions: [],
                    appointments: [],
                    hotels: [{ name: 'Orchard Inn', book_by: new Date('2027-05-01T00:00:00Z') }]
                }
            ]
        );
        assert.match(message.text, /Hotel deadlines/);
        assert.match(message.text, /Orchard Inn: guests book by Saturday, May 1, 2027/);
    });

    it('vendors never see the hotels page', async () => {
        const vendorId = (
            await q(`INSERT INTO vendors (wedding_id, name) VALUES ($1, 'Inn shuttle') RETURNING id;`, [weddingId])
        ).rows[0].id;
        const van = await registeredClient(app.baseUrl, 'Van', 'van@example.com');
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'van@example.com';`,
            [weddingId, vendorId]
        );
        await van.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        assert.equal((await van.get('/hotels')).status, 404);
    });

    it('viewers only read; other weddings get 404; deleting a block frees its guests', async () => {
        const inn = await block('Orchard Inn');
        const asViewer = await viewer.get('/hotels');
        assert.match(textOf(asViewer.body), /Orchard Inn/);
        assert.doesNotMatch(asViewer.body, /action="\/hotels"/);
        await viewer.post(`/hotels/${inn.id}/delete`, {});
        assert.ok(await block('Orchard Inn'));
        await outsider.get('/hotels');
        assert.equal((await outsider.post(`/hotels/${inn.id}/delete`, {})).status, 404);
        await ana.post(`/hotels/${inn.id}/delete`, {});
        assert.equal(await block('Orchard Inn'), undefined);
        assert.equal(await stayingAt(maria), null);
    });
});
