import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TEMPLATE_ITEMS, MAX_TEMPLATES_PER_USER } from '../../src/constants.js';
import { TestClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-103: write a checklist template without a wedding, and edit the tasks inside one.

const PASSWORD = 'correct horse battery';

describe('checklist template editor (REQ-103)', { skip: skipWithoutDb }, () => {
    let app;
    let ivy;
    const q = (sql, params) => app.pool.query(sql, params);
    const register = async (name) => {
        const client = new TestClient(app.baseUrl);
        const email = `${name.toLowerCase()}@example.com`;
        await client.get('/register?as=planner');
        await client.post('/register', {
            as: 'planner',
            name,
            email,
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        const { rows } = await q('SELECT id FROM users WHERE email = $1;', [email]);
        return { client, id: rows[0].id };
    };
    const templatesOf = async (id) =>
        (await q('SELECT id, name, items FROM templates WHERE user_id = $1 ORDER BY created_at, id;', [id])).rows;
    const write = async (client, body, path = '/templates/new') => {
        await client.get('/templates/new');
        return client.post(path, body);
    };

    before(async () => {
        app = await startTestApp();
        ivy = await register('Ivy');
    });
    after(() => app?.close());

    it('writes a template without a wedding', async () => {
        const list = await ivy.client.get('/templates');
        assert.match(list.body, /href="\/templates\/new"/);
        assert.equal((await ivy.client.get('/templates/new')).status, 200);
        const saved = await write(ivy.client, {
            name: 'Photo plan',
            q0_text: 'Agree the style',
            q0_category: 'Photography',
            q0_days: '90',
            q1_text: '',
            q1_category: 'Other',
            q1_days: ''
        });
        assert.equal(saved.location, '/templates');
        const [template] = await templatesOf(ivy.id);
        assert.deepEqual(template.items, [{ text: 'Agree the style', category: 'Photography', daysBefore: 90 }]);
    });

    it('edits the name and tasks, and shows errors with what was typed', async () => {
        const [template] = await templatesOf(ivy.id);
        const path = `/templates/${template.id}/edit`;
        assert.match((await ivy.client.get('/templates')).body, new RegExp(`href="${path}"`));
        assert.match((await ivy.client.get(path)).body, /value="Agree the style"/);

        const wrong = await write(
            ivy.client,
            { name: 'Photo plan', q0_text: 'Kept <b>text</b>', q0_days: 'soon' },
            path
        );
        assert.equal(wrong.status, 400);
        assert.match(wrong.body, /Task 1: Enter a whole number of days/);
        assert.match(wrong.body, /value="Kept &lt;b&gt;text&lt;\/b&gt;"/);

        const saved = await write(
            ivy.client,
            {
                name: 'Photo plan 2',
                q0_text: 'Agree style and shots',
                q0_category: 'Photography',
                q0_days: '80',
                q0_was: 'Agree the style',
                q1_text: 'Send thanks',
                q1_category: 'Other',
                q1_days: '-7'
            },
            path
        );
        assert.equal(saved.location, '/templates');
        const after = await templatesOf(ivy.id);
        assert.equal(after.length, 1);
        assert.equal(after[0].name, 'Photo plan 2');
        assert.deepEqual(
            after[0].items.map((item) => [item.text, item.daysBefore]),
            [
                ['Agree style and shots', 80],
                ['Send thanks', -7]
            ]
        );
    });

    it('the − and + buttons work without JavaScript and save nothing', async () => {
        const before = await templatesOf(ivy.id);
        const added = await write(
            ivy.client,
            { name: 'X', q0_text: 'One', q1_text: 'Two', row_action: 'add:0' },
            `/templates/${before[0].id}/edit`
        );
        assert.equal(added.status, 200);
        assert.match(added.body, /name="q2_text"[^>]*value="Two"/);
        const removed = await write(ivy.client, { name: 'X', q0_text: 'One', q1_text: 'Two', row_action: 'remove:0' });
        assert.match(removed.body, /name="q0_text"[^>]*value="Two"/);
        assert.doesNotMatch(removed.body, /name="q1_text"/);
        assert.deepEqual(await templatesOf(ivy.id), before);
    });

    it('never replaces another template, and holds the largest allowed template', async () => {
        const taken = await write(ivy.client, { name: 'Photo plan 2', q0_text: 'Other' });
        assert.equal(taken.status, 400);
        assert.match(taken.body, /already have a template of this kind/);

        const rows = Array.from({ length: MAX_TEMPLATE_ITEMS }, (_, i) => [
            [`q${i}_text`, `Tâche ${i} ${'é'.repeat(80)}`],
            [`q${i}_category`, 'Other'],
            [`q${i}_days`, String(i)],
            [`q${i}_was`, '']
        ]).flat();
        const big = await write(ivy.client, { name: 'Big', ...Object.fromEntries(rows) });
        assert.equal(big.location, '/templates');
        const saved = (await templatesOf(ivy.id)).find((template) => template.name === 'Big');
        assert.equal(saved.items.length, MAX_TEMPLATE_ITEMS);
    });

    it('a ready-made automation links to its tasks and uses them once edited', async () => {
        const kit = await register('Kit');
        await kit.client.get('/automations');
        await kit.client.post('/automations/ready-made', { starter: 'florist' });
        const [template] = await templatesOf(kit.id);
        const path = `/templates/${template.id}/edit`;
        assert.match((await kit.client.get('/automations')).body, new RegExp(`href="${path}"`));
        await write(
            kit.client,
            { name: 'Flowers', q0_text: 'Choose peonies', q0_category: 'Flowers', q0_days: '10' },
            path
        );

        await kit.client.get('/planner');
        await kit.client.post('/planner/weddings', { name: 'Ana & Luis', wedding_date: '2031-06-14' });
        const { rows } = await q('SELECT wedding_id FROM wedding_members WHERE user_id = $1;', [kit.id]);
        await kit.client.get('/planner');
        await kit.client.post(`/planner/weddings/${rows[0].wedding_id}/open`);
        await kit.client.get('/vendors');
        await kit.client.post('/vendors', { name: 'Bloom', category: 'Florist', status: 'Booked' });
        const added = await q(
            `SELECT to_char(due_date, 'YYYY-MM-DD') AS due FROM checklist_tasks
             WHERE wedding_id = $1 AND text = 'Choose peonies';`,
            [rows[0].wedding_id]
        );
        assert.deepEqual(added.rows, [{ due: '2031-06-04' }]);
    });

    it('is closed to visitors, other people and other kinds of template, and keeps the limit', async () => {
        const [template] = await templatesOf(ivy.id);
        const path = `/templates/${template.id}/edit`;
        const visitor = new TestClient(app.baseUrl);
        assert.match((await visitor.get(path)).location ?? '', /^\/login/);

        const lou = await register('Lou');
        assert.equal((await lou.client.get(path)).status, 404);
        assert.equal((await write(lou.client, { name: 'Mine', q0_text: 'Taken over' }, path)).status, 404);
        assert.equal((await lou.client.get('/templates/not-an-id/edit')).status, 404);
        const schedule = await q(
            `INSERT INTO templates (user_id, kind, name, items) VALUES ($1, 'schedule', 'Day', '[]') RETURNING id;`,
            [lou.id]
        );
        assert.equal((await lou.client.get(`/templates/${schedule.rows[0].id}/edit`)).status, 404);
        assert.equal((await templatesOf(ivy.id))[0].name, 'Photo plan 2');

        await q(
            `INSERT INTO templates (user_id, kind, name, items)
             SELECT $1, 'checklist', 'T' || n, '[]' FROM generate_series(2, $2::int) n;`,
            [lou.id, MAX_TEMPLATES_PER_USER]
        );
        await write(lou.client, { name: 'One too many', q0_text: 'A' });
        assert.equal((await templatesOf(lou.id)).length, MAX_TEMPLATES_PER_USER);
        assert.match((await lou.client.get('/templates')).body, /You can keep up to/);
    });
});
