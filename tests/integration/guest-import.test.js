import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

const PASTE = 'Name\tGroup\tMeal\nMaria Lopez\tFamily\tFish\nTom Reed\tWork\t\nmaria lopez\tFamily\tVeg\n';

describe('guest import from a spreadsheet', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const names = async () =>
        (await q(`SELECT name FROM guests WHERE wedding_id = $1 ORDER BY name;`, [weddingId])).rows.map((r) => r.name);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        await q(`INSERT INTO guests (wedding_id, name) VALUES ($1, 'Tom Reed');`, [weddingId]);
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the guest list has an import form for editors only', async () => {
        assert.match((await ana.get('/guests')).body, /action="\/guests\/import"/);
        assert.doesNotMatch((await viewer.get('/guests')).body, /action="\/guests\/import"/);
    });

    it('shows a preview first: what will be added, and what is skipped and why; nothing is saved yet', async () => {
        await ana.get('/guests');
        const preview = await ana.post('/guests/import', { text: PASTE });
        assert.equal(preview.status, 200);
        const text = textOf(preview.body);
        assert.match(text, /Maria Lopez/);
        assert.match(text, /1 guest will be added/);
        assert.match(text, /Tom Reed.*already on your list/);
        assert.match(text, /maria lopez.*appears more than once/);
        assert.match(preview.body, /action="\/guests\/import\/confirm"/);
        assert.deepEqual(await names(), ['Tom Reed']);
    });

    it('confirming adds the new guests, checked again on the server', async () => {
        await ana.get('/guests');
        const done = await ana.post('/guests/import/confirm', { text: PASTE });
        assert.equal(done.location, '/guests');
        assert.deepEqual(await names(), ['Maria Lopez', 'Tom Reed']);
        const maria = (await q(`SELECT group_name, meal, rsvp FROM guests WHERE name = 'Maria Lopez';`)).rows[0];
        assert.deepEqual(maria, { group_name: 'Family', meal: 'Fish', rsvp: 'Pending' });
        await ana.post('/guests/import/confirm', { text: PASTE });
        assert.deepEqual(await names(), ['Maria Lopez', 'Tom Reed'], 'importing twice adds nobody twice');
    });

    it('an empty paste is refused on the guest list; viewers cannot import', async () => {
        await ana.get('/guests');
        const empty = await ana.post('/guests/import', { text: '  ' });
        assert.equal(empty.status, 400);
        assert.match(textOf(empty.body), /Paste at least one guest/);
        await viewer.post('/guests/import/confirm', { text: 'Sneaky Guest' });
        assert.ok(!(await names()).includes('Sneaky Guest'));
    });

    it('a long paste (hundreds of rows) fits through', async () => {
        await ana.get('/guests');
        const rows = Array.from({ length: 300 }, (_, i) => `Guest number ${i}\tA fairly long group name here\tA meal`);
        const preview = await ana.post('/guests/import', { text: rows.join('\n') });
        assert.equal(preview.status, 200);
        assert.match(textOf(preview.body), /300 guests will be added/);
    });

    it('the preview can be corrected and previewed again, and keeps the list’s filter', async () => {
        await ana.get('/guests?rsvp=Pending');
        const preview = await ana.post('/guests/import', {
            text: 'Name\nFixed Later',
            return_to: '/guests?rsvp=Pending'
        });
        assert.match(preview.body, /<textarea[^>]*name="text"[^>]*>Name\nFixed Later<\/textarea>/);
        assert.match(preview.body, /name="return_to" value="\/guests\?rsvp=Pending"/);
        const done = await ana.post('/guests/import/confirm', {
            text: 'Name\nFixed Later',
            return_to: '/guests?rsvp=Pending'
        });
        assert.equal(done.location, '/guests?rsvp=Pending');
    });

    it('viewers cannot preview either', async () => {
        await viewer.get('/guests');
        const refused = await viewer.post('/guests/import', { text: 'Someone' });
        assert.notEqual(refused.status, 200);
    });

    it('a paste near the size limit is read, not refused by the server', async () => {
        await ana.get('/guests');
        const row = 'Émilie Àçcentuée Ñúñez\tFamília Ünïcode\tPeixe grelhado\n';
        const text = row
            .repeat(Math.floor(95_000 / row.length))
            .split('\n')
            .slice(0, 450)
            .join('\n');
        const preview = await ana.post('/guests/import', { text });
        assert.equal(preview.status, 200);
    });

    it('the database check at the moment of adding uses the same name comparison', async () => {
        const { addGuestsIfMissing } = await import('../../src/models/guests.js');
        await q(`INSERT INTO guests (wedding_id, name) VALUES ($1, 'José Ruiz');`, [weddingId]);
        const added = await addGuestsIfMissing(weddingId, [
            {
                name: 'Jose\u0301  ruiz',
                rsvp: 'Pending',
                diet: null,
                plusOne: null,
                groupName: null,
                meal: null,
                accessibility: null
            }
        ]);
        assert.equal(added, 0);
    });

    it('the guest list and the import form are outside the folded RSVP links panel (QA-007)', async () => {
        await ana.get('/guests');
        await ana.post('/guests/rsvp-links', {});
        const body = (await ana.get('/guests')).body;
        // Every guest has a link now, so the RSVP links panel starts folded: nothing after it may be inside it.
        assert.match(body, /<details class="card disclosure rsvp-links"\s*>/);
        const panel = body.slice(
            body.indexOf('class="card disclosure rsvp-links"'),
            body.indexOf('id="guest-list-heading"')
        );
        const opened = (panel.match(/<details\b/g) ?? []).length + 1;
        assert.equal(
            (panel.match(/<\/details>/g) ?? []).length,
            opened,
            'the panels before the guest list are all closed'
        );
        const forms = [...body.matchAll(/<form\b[\s\S]*?<\/form>/g)].map(([form]) => form);
        for (const form of forms) {
            assert.doesNotMatch(form.slice(1), /<form\b/, 'no form inside another form');
            assert.ok((form.match(/name="_csrf"/g) ?? []).length <= 1, 'one CSRF field per form');
        }
        const closes = forms.find((form) => form.includes('action="/guests/rsvp-settings"'));
        assert.doesNotMatch(closes, /guest-import-text/);
    });
});
