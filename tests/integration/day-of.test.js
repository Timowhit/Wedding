import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp, TestClient } from '../helpers/app.js';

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
    describe('what the offline tick queue (public/js/tick-queue.js) relies on', () => {
        it('tick forms are marked for the queue, with the words app.js needs to redraw the list', async () => {
            const body = (await ana.get('/schedule/day')).body;
            assert.match(body, /<form method="post" action="\/schedule\/[^"]+\/done"[^>]*data-offline-queue/);
            assert.match(body, new RegExp(`data-item-id="${ceremony}"`));
            assert.match(body, /data-dayof-list[^>]*data-pending="Waiting to send"/);
            assert.match(body, /data-dayof-progress="\{done\} of \{total\} done"/);
            assert.match(body, /data-queue-text="Saved for offline\./);
            assert.match(body, /data-queued="\{count\} ticks are waiting/);
            assert.match(body, /src="\/js\/tick-queue\.js\?v=[0-9a-f]+"/);
            const viewerPage = (await viewer.get('/schedule/day')).body;
            assert.doesNotMatch(viewerPage, /data-dayof-queue-status/, 'nothing to queue for a viewer');
        });

        it('the fresh page names its wedding and carries a form token for an editor, never a saved copy', async () => {
            const page = await ana.get('/schedule/day?updated=1');
            assert.equal(page.status, 200);
            assert.equal(page.headers.get('x-fp-wedding'), weddingId);
            assert.match(page.body, /name="_csrf" value="[0-9a-f]+"/);
        });

        it('a tick sent late, or twice, lands on day-of mode and changes nothing more', async () => {
            await q(`UPDATE schedule_items SET done_at = NULL WHERE wedding_id = $1;`, [weddingId]);
            const first = await ana.post(`/schedule/${dinner}/done`, { done: '1' });
            const stamp = await doneAt(dinner);
            const again = await ana.post(`/schedule/${dinner}/done`, { done: '1' });
            assert.match(first.location, /^\/schedule\/day\?updated=1/);
            assert.match(again.location, /^\/schedule\/day\?updated=1/);
            assert.equal((await doneAt(dinner)).toISOString(), stamp.toISOString());
            await ana.post(`/schedule/${dinner}/done`, { done: '0' });
            await ana.post(`/schedule/${dinner}/done`, { done: '0' });
            assert.equal(await doneAt(dinner), null);
        });

        it('a tick sent late keeps the time it was tapped, within limits, and says so on screen (CLD-053)', async () => {
            const HOUR = 60 * 60 * 1000;
            await q(`UPDATE schedule_items SET done_at = NULL WHERE wedding_id = $1;`, [weddingId]);
            await q(`UPDATE weddings SET time_zone = 'America/New_York' WHERE id = $1;`, [weddingId]);
            const tapped = Date.now() - 3 * HOUR;
            await ana.post(`/schedule/${dinner}/done`, { done: '1', tapped_at: String(tapped) });
            assert.equal((await doneAt(dinner)).getTime(), tapped);
            const wall = new Intl.DateTimeFormat('en-US', {
                timeZone: 'America/New_York',
                hour: 'numeric',
                minute: '2-digit'
            }).format(tapped);
            assert.match(textOf((await ana.get('/schedule/day')).body), new RegExp(`Dinner Done Tapped at ${wall}`));

            const before = Date.now();
            await ana.post(`/schedule/${photos}/done`, { done: '1', tapped_at: String(Date.now() + 5 * HOUR) });
            const future = (await doneAt(photos)).getTime();
            assert.ok(future >= before - 1000 && future <= Date.now() + 1000, 'a fast device clock is cut back to now');

            await ana.post(`/schedule/${ceremony}/done`, { done: '1', tapped_at: String(Date.now() - 72 * HOUR) });
            assert.ok(Date.now() - (await doneAt(ceremony)).getTime() < HOUR, 'older than two days: now');

            await ana.post(`/schedule/${dinner}/done`, { done: '1', tapped_at: String(Date.now() - HOUR) });
            assert.equal((await doneAt(dinner)).getTime(), tapped, 'a second tick keeps the first time');
            await ana.post(`/schedule/${dinner}/done`, { done: '0', tapped_at: String(tapped) });
            assert.equal(await doneAt(dinner), null, 'an undo clears it, whatever time it sends');
            assert.doesNotMatch(
                textOf((await ana.get('/schedule/day')).body),
                /Dinner Tapped at/,
                'no tap time on an item that is not done'
            );
            await q(`UPDATE weddings SET time_zone = NULL WHERE id = $1;`, [weddingId]);
        });

        it('says when it was tapped in every language', async () => {
            await q(`UPDATE schedule_items SET done_at = NULL WHERE wedding_id = $1;`, [weddingId]);
            await ana.post(`/schedule/${dinner}/done`, { done: '1' });
            const words = { es: 'Marcado a las', fr: 'Coché à', pt: 'Marcado às' };
            try {
                for (const [lang, phrase] of Object.entries(words)) {
                    await q(`UPDATE users SET language = $1 WHERE email = 'ana@example.com';`, [lang]);
                    assert.match(textOf((await ana.get('/schedule/day')).body), new RegExp(phrase), lang);
                }
            } finally {
                await q(`UPDATE users SET language = 'en' WHERE email = 'ana@example.com';`);
            }
        });

        it('signed out, the page sends people to sign in (the queue keeps its ticks)', async () => {
            const anon = new TestClient(app.baseUrl);
            const page = await anon.get('/schedule/day?updated=1');
            assert.equal(page.status, 302);
            assert.match(page.location, /^\/login/);
        });
    });

    describe('setup and teardown checklists (REQ-005)', () => {
        const idOf = async (title) =>
            (await one(`SELECT id FROM schedule_items WHERE wedding_id = $1 AND title = $2;`, [weddingId, title])).id;

        it('a schedule of the event alone shows no part-of-the-day headings', async () => {
            await q(`UPDATE schedule_items SET done_at = NULL WHERE wedding_id = $1;`, [weddingId]);
            const page = await ana.get('/schedule/day');
            assert.doesNotMatch(page.body, /class="section-heading dayof__phase"/);
            assert.doesNotMatch((await ana.get('/schedule')).body, /class="timeline__phase"/);
        });

        it('an editor adds setup and teardown items; a tampered part of the day saves nothing', async () => {
            await ana.get('/schedule');
            const setup = await ana.post('/schedule', { phase: 'setup', starts_at: '12:00', title: 'Set out chairs' });
            assert.equal(setup.location, '/schedule');
            await ana.post('/schedule', { phase: 'teardown', starts_at: '23:30', title: 'Load the van' });
            // After midnight, but still teardown: it stays after the event (within a part, items keep clock order).
            await ana.post('/schedule', { phase: 'teardown', starts_at: '00:30', title: 'Lock the barn' });
            const tampered = await ana.post('/schedule', { phase: 'backstage', starts_at: '13:00', title: 'Bad part' });
            assert.equal(tampered.status, 400);
            assert.match(tampered.body, /id="phase"[^>]*aria-invalid="true"/);
            assert.equal((await one(`SELECT COUNT(*)::int AS n FROM schedule_items WHERE title = 'Bad part';`)).n, 0);
        });

        it('day-of mode lists setup, the event, then teardown under headings, with setup next', async () => {
            const page = await ana.get('/schedule/day');
            // The list itself, not the last-minute changes above it, which name the same items.
            const text = textOf(page.body.slice(page.body.indexOf('data-dayof-list')));
            const order = [
                'Setup',
                'Set out chairs',
                'The event',
                'Ceremony',
                'Dinner',
                'Teardown',
                'Lock the barn',
                'Load the van'
            ];
            const positions = order.map((word) => text.indexOf(word));
            assert.ok(
                positions.every((at) => at >= 0),
                `all present: ${positions}`
            );
            assert.deepEqual(
                [...positions].sort((a, b) => a - b),
                positions,
                'in this order'
            );
            assert.match(page.body, /<h2 class="section-heading dayof__phase" id="phase-setup">Setup<\/h2>/);
            assert.match(page.body, /<ol class="dayof__list" aria-labelledby="phase-teardown">/);
            const chairs = await idOf('Set out chairs');
            assert.match(page.body, new RegExp(`id="item-${chairs}"[^>]*aria-current="step"`));
            assert.match(textOf(page.body), /0 of 6 done/, 'one progress count for the whole day');
            assert.match(page.body, /<div class="dayof__lists" data-dayof-list[^>]*data-pending="Waiting to send"/);
            assert.match(page.body, new RegExp(`action="/schedule/${chairs}/done"[^>]*data-offline-queue`));
        });

        it('ticking the last setup item moves on to the event; the last event item to teardown', async () => {
            const chairs = await idOf('Set out chairs');
            assert.equal(
                (await ana.post(`/schedule/${chairs}/done`, { done: '1' })).location,
                `/schedule/day?updated=1#item-${ceremony}`
            );
            for (const id of [ceremony, photos]) await ana.post(`/schedule/${id}/done`, { done: '1' });
            const barn = await idOf('Lock the barn');
            assert.equal(
                (await ana.post(`/schedule/${dinner}/done`, { done: '1' })).location,
                `/schedule/day?updated=1#item-${barn}`
            );
        });

        it('the schedule groups the parts too, and the edit form keeps the part of the day', async () => {
            const schedule = await ana.get('/schedule');
            assert.match(schedule.body, /<h3 class="timeline__phase" id="timeline-setup">Setup<\/h3>/);
            assert.match(schedule.body, /<option value="setup"\s*>Setup<\/option>/);
            const chairs = await idOf('Set out chairs');
            const edit = await ana.get(`/schedule/${chairs}/edit`);
            assert.match(edit.body, /<option value="setup"\s*selected>Setup<\/option>/);
            await ana.post(`/schedule/${chairs}/edit`, { phase: 'event', starts_at: '12:00', title: 'Set out chairs' });
            assert.equal((await one(`SELECT phase FROM schedule_items WHERE id = $1;`, [chairs])).phase, 'event');
            await ana.post(`/schedule/${chairs}/edit`, { phase: 'setup', starts_at: '12:00', title: 'Set out chairs' });
        });

        it('viewers and vendors see the checklists but cannot add to them, and the headings are translated', async () => {
            const viewed = await viewer.get('/schedule/day');
            assert.match(textOf(viewed.body), /Setup.*Teardown/);
            assert.doesNotMatch(viewed.body, /\/done"/);
            const before = (
                await one(`SELECT COUNT(*)::int AS n FROM schedule_items WHERE wedding_id = $1;`, [weddingId])
            ).n;
            await viewer.post('/schedule', { phase: 'setup', starts_at: '11:00', title: 'Viewer item' });
            await flo.post('/schedule', { phase: 'setup', starts_at: '11:00', title: 'Vendor item' });
            const after = (
                await one(`SELECT COUNT(*)::int AS n FROM schedule_items WHERE wedding_id = $1;`, [weddingId])
            ).n;
            assert.equal(after, before);
            assert.match(textOf((await flo.get('/schedule/day')).body), /Setup.*Teardown/);
        });

        it('another wedding cannot tick a setup item', async () => {
            const chairs = await idOf('Set out chairs');
            await q(`UPDATE schedule_items SET done_at = NULL WHERE id = $1;`, [chairs]);
            assert.equal((await outsider.post(`/schedule/${chairs}/done`, { done: '1' })).status, 404);
            assert.equal(await doneAt(chairs), null);
        });
    });

    describe('last-minute changes (REQ-005)', () => {
        const clearLog = () => q(`DELETE FROM activity_log WHERE wedding_id = $1;`, [weddingId]);
        const changesOf = (body) => {
            const at = body.indexOf('id="changes-heading"');
            return at < 0 ? null : textOf(body.slice(at, body.indexOf('</section>', at)));
        };

        it('nothing changed lately: no section', async () => {
            await clearLog();
            assert.equal(changesOf((await ana.get('/schedule/day')).body), null);
        });

        it('edits, additions and removals show newest first, named, with who and when; ticks do not', async () => {
            await ana.get('/schedule');
            await ana.post('/schedule', { starts_at: '17:00', title: 'Speeches' });
            const speeches = (
                await one(`SELECT id FROM schedule_items WHERE wedding_id = $1 AND title = 'Speeches';`, [weddingId])
            ).id;
            await ana.post(`/schedule/${dinner}/edit`, { starts_at: '18:30', title: 'Dinner' });
            await ana.post(`/schedule/${speeches}/delete`, {});
            await ana.post(`/schedule/${ceremony}/done`, { done: '1' });
            const changes = changesOf((await ana.get('/schedule/day')).body);
            assert.ok(changes, 'shown');
            assert.match(changes, /Last-minute changes/);
            const removed = changes.indexOf('“Speeches” removed from the schedule.');
            const saved = changes.indexOf('“Dinner” saved.');
            const added = changes.indexOf('“Speeches” added to the schedule.');
            assert.ok(removed >= 0 && saved > removed && added > saved, changes);
            assert.match(changes, /by Ana/);
            assert.match(changes, /\d{1,2}:\d{2}/);
            assert.doesNotMatch(changes, /Ceremony done/, 'ticks are on the list itself');
            await ana.post(`/schedule/${ceremony}/done`, { done: '0' });
        });

        it('older than 24 hours drops off; removals logged before they were named still read well', async () => {
            await q(
                `UPDATE activity_log SET created_at = NOW() - INTERVAL '25 hours' WHERE wedding_id = $1 AND key = 'schedule.added';`,
                [weddingId]
            );
            await q(
                `INSERT INTO activity_log (wedding_id, actor_name, key, vars) VALUES ($1, 'Ana', 'schedule.removed', '{}');`,
                [weddingId]
            );
            const changes = changesOf((await ana.get('/schedule/day')).body);
            assert.doesNotMatch(changes, /added to the schedule/);
            assert.match(changes, /Removed from the schedule\./);
            assert.doesNotMatch(changes, /\{title\}/);
        });

        it('viewers see the changes; vendors, who cannot read the activity log, do not', async () => {
            assert.match(changesOf((await viewer.get('/schedule/day')).body) ?? '', /“Dinner” saved\./);
            const vendorPage = (await flo.get('/schedule/day')).body;
            assert.equal(changesOf(vendorPage), null);
            assert.doesNotMatch(vendorPage, /Last-minute changes/);
        });

        it("another wedding's changes never show", async () => {
            await outsider.get('/schedule');
            await outsider.post('/schedule', { starts_at: '10:00', title: 'Outsider brunch' });
            assert.doesNotMatch((await ana.get('/schedule/day')).body, /Outsider brunch/);
            assert.match(changesOf((await outsider.get('/schedule/day')).body), /“Outsider brunch” added/);
        });

        it('a removal from another wedding, or of an id that is not one, is not found and logs nothing', async () => {
            await clearLog();
            assert.equal((await outsider.post(`/schedule/${dinner}/delete`, {})).status, 404);
            assert.equal((await ana.post('/schedule/nope/delete', {})).status, 404);
            assert.ok(await one(`SELECT id FROM schedule_items WHERE id = $1;`, [dinner]));
            assert.equal(changesOf((await ana.get('/schedule/day')).body), null);
        });
    });

    describe('offline status (REQ-005)', () => {
        it('day-of mode carries the status app.js fills in, in place of the general offline banner', async () => {
            const page = (await ana.get('/schedule/day')).body;
            assert.match(page, /<p class="offline-status" data-offline-status role="status" hidden/);
            assert.match(page, /data-text-ready="Ready without signal: saved on this phone at \{time\}\."/);
            assert.match(page, /data-text-offline="No connection\. You’re seeing this page as it was at \{time\}\."/);
            assert.match(page, /data-text-unsupported="[^"]*Print the schedule as a backup\."/);
            assert.doesNotMatch(page, /data-offline-banner/, 'one offline message on the page, not two');
            assert.match((await ana.get('/schedule')).body, /data-offline-banner/, 'other pages keep the banner');
        });

        it('viewers and vendors see it too: following along offline matters to them as well', async () => {
            assert.match((await viewer.get('/schedule/day')).body, /data-offline-status/);
            assert.match((await flo.get('/schedule/day')).body, /data-offline-status/);
        });

        it('the status is translated', async () => {
            await ana.post('/language', { language: 'fr', return_to: '/schedule/day' });
            assert.match((await ana.get('/schedule/day')).body, /data-text-ready="Prêt sans réseau/);
            await ana.post('/language', { language: 'en', return_to: '/schedule/day' });
        });
    });
});
