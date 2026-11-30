import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('gifts and thank-you notes', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let outsider;
    let weddingId;
    let maria;
    const q = (sql, params) => app.pool.query(sql, params);
    const gift = async (what) => (await q(`SELECT * FROM gifts WHERE description = $1;`, [what])).rows[0];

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
        maria = (await q(`INSERT INTO guests (wedding_id, name) VALUES ($1, 'Maria Lopez') RETURNING id;`, [weddingId]))
            .rows[0].id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('an editor records a gift from a guest, or from someone not on the list', async () => {
        const page = await ana.get('/gifts');
        assert.equal(page.status, 200);
        assert.match(page.body, /href="\/gifts"/, 'in the menu');
        const added = await ana.post('/gifts', {
            guest_id: maria,
            from_name: '',
            description: 'Stand mixer',
            received_on: '2027-06-13'
        });
        assert.equal(added.location, '/gifts');
        await ana.post('/gifts', {
            guest_id: '',
            from_name: 'The Reeds',
            description: 'Picture frame',
            received_on: ''
        });
        const text = textOf((await ana.get('/gifts')).body);
        assert.match(text, /Stand mixer.*Maria Lopez/);
        assert.match(text, /Picture frame.*The Reeds/);
        assert.match(text, /2 thank-you notes to send/);
    });

    it('needs a description and someone it is from; a guest must be one of this wedding’s', async () => {
        await ana.get('/gifts');
        assert.equal((await ana.post('/gifts', { description: '', from_name: 'X' })).status, 400);
        const nobody = await ana.post('/gifts', { description: 'Mystery box', guest_id: '', from_name: '' });
        assert.equal(nobody.status, 400);
        assert.match(nobody.body, /value="Mystery box"/);
        const foreignGuest = (
            await q(
                `INSERT INTO guests (wedding_id, name) SELECT wm.wedding_id, 'Foreign' FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'oli@example.com' RETURNING id;`
            )
        ).rows[0].id;
        assert.equal((await ana.post('/gifts', { description: 'Sneaky', guest_id: foreignGuest })).status, 400);
    });

    it('marks a thank-you note as sent, and back', async () => {
        const mixer = await gift('Stand mixer');
        await ana.get('/gifts');
        await ana.post(`/gifts/${mixer.id}/thanked`, { thanked: '1' });
        assert.ok((await gift('Stand mixer')).thanked_on);
        assert.match(textOf((await ana.get('/gifts')).body), /1 thank-you note to send/);
        await ana.post(`/gifts/${mixer.id}/thanked`, { thanked: '0' });
        assert.equal((await gift('Stand mixer')).thanked_on, null);
    });

    it('after the wedding, the wrap-up card counts the notes still to send', async () => {
        await q(`UPDATE weddings SET wedding_date = '2020-01-01' WHERE id = $1;`, [weddingId]);
        const dashboard = textOf((await ana.get('/')).body);
        assert.match(dashboard, /2 thank-you notes to send/);
    });

    it('viewers only read; other weddings get 404; editors delete', async () => {
        const frame = await gift('Picture frame');
        const asViewer = await viewer.get('/gifts');
        assert.match(textOf(asViewer.body), /Picture frame/);
        assert.doesNotMatch(asViewer.body, /action="\/gifts"/);
        await viewer.post(`/gifts/${frame.id}/thanked`, { thanked: '1' });
        assert.equal((await gift('Picture frame')).thanked_on, null);
        await outsider.get('/gifts');
        assert.equal((await outsider.post(`/gifts/${frame.id}/delete`, {})).status, 404);
        await ana.post(`/gifts/${frame.id}/delete`, {});
        assert.equal(await gift('Picture frame'), undefined);
    });

    it('a gift keeps who gave it after their guest is deleted, and a typed card name wins', async () => {
        const jo = (await q(`INSERT INTO guests (wedding_id, name) VALUES ($1, 'Jo Park') RETURNING id;`, [weddingId]))
            .rows[0].id;
        await ana.get('/gifts');
        await ana.post('/gifts', { guest_id: jo, from_name: '', description: 'Vase' });
        await ana.post('/gifts', { guest_id: jo, from_name: 'Jo & Sam', description: 'Teapot' });
        await q(`DELETE FROM guests WHERE id = $1;`, [jo]);
        const text = textOf((await ana.get('/gifts')).body);
        assert.match(text, /Vase From Jo Park/);
        assert.match(text, /Teapot From Jo &amp; Sam|Teapot From Jo & Sam/);
    });

    it('marking a note sent again keeps the day it was first sent', async () => {
        const vase = await gift('Vase');
        await q(`UPDATE gifts SET thanked_on = '2026-01-01' WHERE id = $1;`, [vase.id]);
        await ana.get('/gifts');
        await ana.post(`/gifts/${vase.id}/thanked`, { thanked: '1' });
        const row = (await q(`SELECT to_char(thanked_on, 'YYYY-MM-DD') AS d FROM gifts WHERE id = $1;`, [vase.id]))
            .rows[0];
        assert.equal(row.d, '2026-01-01');
    });

    it('the notes still to send are listed oldest first', async () => {
        await q(
            `INSERT INTO gifts (wedding_id, description, from_name, received_on) VALUES ($1, 'Late gift', 'A', '2027-07-01'), ($1, 'Early gift', 'B', '2027-06-01');`,
            [weddingId]
        );
        const text = textOf((await ana.get('/gifts')).body);
        assert.ok(text.indexOf('Early gift') < text.indexOf('Late gift'));
    });
});
