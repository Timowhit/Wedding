import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('checklist task dependencies (CLD-072)', { skip: skipWithoutDb }, () => {
    let app;
    let bea;
    let cal;
    let val;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const task = async (text, wedding = weddingId) =>
        (await one(`INSERT INTO checklist_tasks (wedding_id, text) VALUES ($1, $2) RETURNING id;`, [wedding, text])).id;
    const isDone = async (id) => (await one(`SELECT done FROM checklist_tasks WHERE id = $1;`, [id])).done;
    const links = async () =>
        (
            await q(
                `SELECT t.text AS task, p.text AS waits_for FROM checklist_task_dependencies d
                 JOIN checklist_tasks t ON t.id = d.task_id JOIN checklist_tasks p ON p.id = d.depends_on_id
                 WHERE d.wedding_id = $1 ORDER BY 1, 2;`,
                [weddingId]
            )
        ).rows.map((row) => [row.task, row.waits_for]);
    /** Saves a task through the edit form, keeping its text, with what it waits for. */
    const edit = async (client, id, dependsOn) => {
        const { text } = await one(`SELECT text FROM checklist_tasks WHERE id = $1;`, [id]);
        await client.get(`/checklist/${id}/edit`);
        const body = new URLSearchParams({
            _csrf: client.csrfToken,
            text,
            category: 'Other',
            due_date: '',
            priority: 'normal',
            assignee_id: ''
        });
        for (const other of dependsOn) body.append('depends_on', other);
        return client.request(`/checklist/${id}/edit`, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body
        });
    };

    before(async () => {
        app = await startTestApp();
        bea = await registeredClient(app.baseUrl, 'Bea', 'bea@example.com');
        cal = await registeredClient(app.baseUrl, 'Cal', 'cal@example.com');
        val = await registeredClient(app.baseUrl, 'Val', 'val@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'bea@example.com';`
            )
        ).wedding_id;
        for (const [email, role] of [
            ['cal@example.com', 'client'],
            ['val@example.com', 'viewer']
        ]) {
            await q(
                `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, $2 FROM users WHERE email = $3;`,
                [weddingId, role, email]
            );
        }
        await cal.post('/wedding/switch', { wedding_id: weddingId, return_to: '/checklist' });
        await val.post('/wedding/switch', { wedding_id: weddingId, return_to: '/checklist' });
    });
    after(() => app?.close());

    it('the edit page offers the wedding’s other tasks and saves what a task waits for', async () => {
        const venue = await task('Book venue');
        const invites = await task('Send invitations');
        const page = (await bea.get(`/checklist/${invites}/edit`)).body;
        assert.match(page, /<label for="depends_on">Waits for/);
        assert.match(page, new RegExp(`<option value="${venue}"`));
        assert.doesNotMatch(page, new RegExp(`<option value="${invites}"`), 'never itself');

        const saved = await edit(bea, invites, [venue]);
        assert.equal(saved.status, 302);
        assert.deepEqual(await links(), [['Send invitations', 'Book venue']]);
        assert.match(
            (await bea.get(`/checklist/${invites}/edit`)).body,
            new RegExp(`<option value="${venue}" selected>`)
        );
        assert.match(textOf((await bea.get('/checklist')).body), /Send invitations .*Waiting on: Book venue/);
    });

    it('ticking waits for the prerequisite; unticking always works', async () => {
        const venue = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Book venue';`)).id;
        const invites = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Send invitations';`)).id;
        await bea.get('/checklist');
        const refused = await bea.post(`/checklist/${invites}/toggle`, { return_to: '/checklist' });
        assert.equal(refused.status, 302);
        assert.equal(await isDone(invites), false);
        assert.match(
            textOf((await bea.get('/checklist')).body),
            /This task is waiting on: Book venue\. Tick those off first\./
        );

        await bea.post(`/checklist/${venue}/toggle`, {});
        await bea.post(`/checklist/${invites}/toggle`, {});
        assert.equal(await isDone(invites), true, 'allowed once the venue is done');
        assert.doesNotMatch(textOf((await bea.get('/checklist')).body), /Waiting on:/);

        await bea.post(`/checklist/${venue}/toggle`, {});
        assert.equal(await isDone(venue), false, 'a prerequisite can still be unticked');
        await bea.post(`/checklist/${invites}/toggle`, {});
        assert.equal(await isDone(invites), false, 'and so can the task that waited');
    });

    it('a client follows the same order; a viewer cannot tick or edit at all', async () => {
        const invites = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Send invitations';`)).id;
        await cal.get('/checklist');
        await cal.post(`/checklist/${invites}/toggle`, {});
        assert.equal(await isDone(invites), false, 'the client is refused while the venue is open');

        await val.get('/checklist');
        const tick = await val.post(`/checklist/${invites}/toggle`, {});
        assert.equal(tick.location, '/checklist', 'a viewer is sent back with the view-only notice');
        assert.equal(await isDone(invites), false);
        assert.equal((await val.get(`/checklist/${invites}/edit`)).location, '/checklist');
        assert.match(textOf((await val.get('/checklist')).body), /Waiting on: Book venue/, 'the viewer sees why');
    });

    it('loops of two and three are refused and change nothing', async () => {
        const venue = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Book venue';`)).id;
        const invites = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Send invitations';`)).id;
        const two = await edit(bea, venue, [invites]);
        assert.equal(two.status, 400);
        assert.match(textOf(two.body), /Those tasks already wait for this one/);
        assert.match(two.body, new RegExp(`<option value="${invites}" selected>`), 'the choice is kept on the form');

        const rsvp = await task('Chase RSVPs');
        assert.equal((await edit(bea, rsvp, [invites])).status, 302);
        const before = await links();
        const renamed = await edit(bea, venue, [rsvp]);
        assert.equal(renamed.status, 400, 'venue → RSVPs → invitations → venue');
        assert.deepEqual(await links(), before);
        assert.equal((await one(`SELECT text FROM checklist_tasks WHERE id = $1;`, [venue])).text, 'Book venue');

        // The database refuses a task waiting for itself even past the app.
        await assert.rejects(
            q(`INSERT INTO checklist_task_dependencies (task_id, depends_on_id, wedding_id) VALUES ($1, $1, $2);`, [
                venue,
                weddingId
            ]),
            /checklist_task_dependencies_not_self/
        );
    });

    it('a task from another wedding is refused by the form and by the database', async () => {
        const other = (await one(`INSERT INTO weddings (name) VALUES ('Elsewhere') RETURNING id;`)).id;
        const theirs = await task('Their task', other);
        const venue = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Book venue';`)).id;
        const response = await edit(bea, venue, [theirs]);
        assert.equal(response.status, 400);
        assert.match(textOf(response.body), /Waits for/);
        assert.doesNotMatch(response.body, /Their task/);
        await assert.rejects(
            q(`INSERT INTO checklist_task_dependencies (task_id, depends_on_id, wedding_id) VALUES ($1, $2, $3);`, [
                venue,
                theirs,
                weddingId
            ]),
            /foreign key/
        );
    });

    it('clearing the choice removes the link; deleting a prerequisite frees the task', async () => {
        const rsvp = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Chase RSVPs';`)).id;
        assert.equal((await edit(bea, rsvp, [])).status, 302);
        assert.deepEqual(await links(), [['Send invitations', 'Book venue']]);

        const venue = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Book venue';`)).id;
        await bea.get('/checklist');
        await bea.post(`/checklist/${venue}/delete`, {});
        assert.deepEqual(await links(), []);
        const invites = (await one(`SELECT id FROM checklist_tasks WHERE text = 'Send invitations';`)).id;
        await bea.post(`/checklist/${invites}/toggle`, {});
        assert.equal(await isDone(invites), true);
    });

    it('a checklist template keeps the links when saved and applied to another wedding', async () => {
        const dress = await task('Buy dress');
        const fitting = await task('Dress fitting');
        assert.equal((await edit(bea, fitting, [dress])).status, 302);
        await bea.get('/checklist');
        await bea.post('/checklist/template', { name: 'With order' });

        // A second wedding of Bea's, switched to, gets the template.
        const second = (await one(`INSERT INTO weddings (name) VALUES ('Second') RETURNING id;`)).id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'owner' FROM users WHERE email = 'bea@example.com';`,
            [second]
        );
        await bea.post('/wedding/switch', { wedding_id: second, return_to: '/checklist' });
        const template = (await one(`SELECT id FROM templates WHERE name = 'With order';`)).id;
        await bea.get('/checklist');
        await bea.post('/checklist/from-template', { template_id: template });
        const copied = await q(
            `SELECT t.text AS task, p.text AS waits_for FROM checklist_task_dependencies d
             JOIN checklist_tasks t ON t.id = d.task_id JOIN checklist_tasks p ON p.id = d.depends_on_id
             WHERE d.wedding_id = $1;`,
            [second]
        );
        assert.deepEqual(
            copied.rows.map((row) => [row.task, row.waits_for]),
            [['Dress fitting', 'Buy dress']]
        );

        // Applying it again adds nothing twice.
        await bea.post('/checklist/from-template', { template_id: template });
        assert.equal(
            (await one(`SELECT count(*)::int AS n FROM checklist_task_dependencies WHERE wedding_id = $1;`, [second]))
                .n,
            1
        );
        await bea.post('/wedding/switch', { wedding_id: weddingId, return_to: '/checklist' });
    });

    it('a stored template with a loop applies without one', async () => {
        const owner = (await one(`SELECT id FROM users WHERE email = 'bea@example.com';`)).id;
        const { id } = await one(
            `INSERT INTO templates (user_id, kind, name, items) VALUES ($1, 'checklist', 'Tampered', $2::jsonb) RETURNING id;`,
            [
                owner,
                JSON.stringify([
                    { text: 'Loop A', category: 'Other', waitsFor: ['Loop B'] },
                    { text: 'Loop B', category: 'Other', waitsFor: ['Loop A'] }
                ])
            ]
        );
        await bea.get('/checklist');
        await bea.post('/checklist/from-template', { template_id: id });
        assert.deepEqual(
            (await links()).filter(([name]) => name.startsWith('Loop')),
            [['Loop A', 'Loop B']],
            'the first link is kept, the one closing the loop is skipped'
        );
    });

    it('the field and messages read in every language', async () => {
        const anyTask = (
            await one(`SELECT id FROM checklist_tasks WHERE text = 'Dress fitting' AND wedding_id = $1;`, [weddingId])
        ).id;
        for (const [lang, label] of Object.entries({ es: 'Espera a', fr: 'Attend', pt: 'Aguarda' })) {
            await bea.post('/language', { language: lang, return_to: '/checklist' });
            const page = textOf((await bea.get(`/checklist/${anyTask}/edit`)).body);
            assert.match(page, new RegExp(label), lang);
            assert.doesNotMatch(page, /checklist\.[a-zA-Z]+|field\.depends_on/, `${lang}: no missing key`);
        }
        await bea.post('/language', { language: 'en', return_to: '/checklist' });
    });
});
