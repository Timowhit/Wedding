import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('day-of checklist: the schedule as big buttons on the day', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let flo;
    let outsider;
    let weddingId;
    let ceremony;
    let photos;
    let dinner;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const doneAt = async (id) => (await one(`SELECT done_at FROM schedule_items WHERE id = $1;`, [id])).done_at;
    const item = async (title, startsAt, extra = {}) =>
        (
            await one(
                `INSERT INTO schedule_items (wedding_id, starts_at, title, notes, vendor_id) VALUES ($1, $2, $3, $4, $5) RETURNING id;`,
                [weddingId, startsAt, title, extra.notes ?? null, extra.vendorId ?? null]
            )
        ).id;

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
            await one(`INSERT INTO vendors (wedding_id, name) VALUES ($1, 'Bloom') RETURNING id;`, [weddingId])
        ).id;
        dinner = await item('Dinner', '18:00', { notes: 'Band notes only' });
        ceremony = await item('Ceremony', '15:00', { notes: 'Flowers at the arch', vendorId: bloom });
        photos = await item('Photos', '16:00', { notes: 'Family list' });
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';
             INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`
                .replaceAll('$1', `'${weddingId}'`)
                .replaceAll('$2', `'${bloom}'`)
        );
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        await flo.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the schedule links to day-of mode, which lists the items in time order with the next one marked', async () => {
        const schedule = await ana.get('/schedule');
        assert.match(
            schedule.body,
            /href="\/schedule\/day"[^>]*data-offline-page/,
            'saved for offline with the schedule'
        );
        const page = await ana.get('/schedule/day');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.ok(text.indexOf('Ceremony') < text.indexOf('Photos') && text.indexOf('Photos') < text.indexOf('Dinner'));
        assert.match(page.body, new RegExp(`id="item-${ceremony}"[^>]*aria-current="step"`));
        assert.match(text, /Next up/);
        assert.match(text, /0 of 3 done/);
        assert.match(page.body, new RegExp(`action="/schedule/${ceremony}/done"`));
    });

    it('an editor ticks an item off; the next one becomes next; undo puts it back', async () => {
        const done = await ana.post(`/schedule/${ceremony}/done`, { done: '1' });
        assert.equal(
            done.location,
            `/schedule/day?updated=1#item-${photos}`,
            'lands on what comes next, never a saved copy'
        );
        assert.ok(await doneAt(ceremony));
        const page = await ana.get('/schedule/day');
        assert.match(page.body, new RegExp(`id="item-${photos}"[^>]*aria-current="step"`));
        assert.match(textOf(page.body), /1 of 3 done/);
        assert.match(page.body, /aria-label="Undo: Ceremony"/);
        assert.match(page.body, /aria-label="Mark done: Photos"/, 'the button is not the same word as the Done chip');
        assert.doesNotMatch(textOf(page.body), /Flowers at the arch/, 'a done item hides its notes');
        assert.match(page.body, /<form method="post" action="\/schedule\/[^"]+\/done"[^>]*data-needs-connection/);
        await ana.post(`/schedule/${ceremony}/done`, { done: '0' });
        assert.equal(await doneAt(ceremony), null);
    });

    it('ticking again keeps the time it was first done', async () => {
        await q(`UPDATE schedule_items SET done_at = '2027-06-12T22:00:00Z' WHERE id = $1;`, [photos]);
        await ana.get('/schedule/day');
        await ana.post(`/schedule/${photos}/done`, { done: '1' });
        assert.equal((await doneAt(photos)).toISOString(), '2027-06-12T22:00:00.000Z');
    });

    it('when everything is done it says so; an editor can clear every tick after a rehearsal', async () => {
        await ana.post(`/schedule/${ceremony}/done`, { done: '1' });
        const last = await ana.post(`/schedule/${dinner}/done`, { done: '1' });
        assert.equal(last.location, '/schedule/day?updated=1');
        assert.match(textOf((await ana.get('/schedule/day')).body), /Everything is done/);
        const unconfirmed = await ana.post('/schedule/day/reset', {});
        assert.equal(unconfirmed.status, 400, 'one slip of the thumb clears nothing');
        assert.ok(await doneAt(dinner));
        assert.equal((await ana.post('/schedule/day/reset', { confirm: '1' })).location, '/schedule/day');
        assert.equal(
            (
                await one(
                    `SELECT COUNT(*)::int AS n FROM schedule_items WHERE wedding_id = $1 AND done_at IS NOT NULL;`,
                    [weddingId]
                )
            ).n,
            0
        );
    });

    it('viewers follow along but cannot tick', async () => {
        const page = await viewer.get('/schedule/day');
        assert.equal(page.status, 200);
        assert.doesNotMatch(page.body, /\/done"/);
        assert.doesNotMatch(page.body, /\/schedule\/day\/reset/);
        assert.equal((await viewer.post(`/schedule/${ceremony}/done`, { done: '1' })).location, '/schedule');
        assert.equal((await viewer.post('/schedule/day/reset', { confirm: '1' })).location, '/schedule');
        assert.equal(await doneAt(ceremony), null);
    });

    it('a vendor follows along with details only on their own items, and cannot tick', async () => {
        const page = await flo.get('/schedule/day');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Flowers at the arch/);
        assert.doesNotMatch(text, /Family list|Band notes only/);
        assert.equal((await flo.post(`/schedule/${ceremony}/done`, { done: '1' })).status, 404);
        assert.equal(await doneAt(ceremony), null);
    });

    it('other weddings get 404, and so does an id that is not one', async () => {
        await outsider.get('/');
        assert.equal((await outsider.post(`/schedule/${ceremony}/done`, { done: '1' })).status, 404);
        assert.equal(await doneAt(ceremony), null);
        assert.equal((await ana.post('/schedule/nope/done', { done: '1' })).status, 404);
    });
});
