import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';

describe('a new planner’s home', { skip: skipWithoutDb }, () => {
    let app;
    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('shows only the form to add a wedding until there is one (REQ-099)', async () => {
        const client = new TestClient(app.baseUrl);
        await client.get('/register?as=planner');
        await client.post('/register', {
            as: 'planner',
            name: 'Fern',
            email: 'fern@example.com',
            business_name: '',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        const rest = [/id="workload-heading"/, /id="planner-due-heading"/, /id="weddings-heading"/, /id="search-q"/];
        let page = await client.get('/planner');
        assert.match(page.body, /<details[^>]*id="add-client-wedding"[^>]* open/);
        for (const part of rest) assert.doesNotMatch(page.body, part);

        const refused = await client.post('/planner/weddings', { name: '', wedding_date: '' });
        assert.equal(refused.status, 400);
        for (const part of rest) assert.doesNotMatch(refused.body, part);

        // A lead waiting for an answer is worth showing before the first wedding.
        await app.pool.query(
            `INSERT INTO leads (user_id, name, stage, follow_up_on)
             SELECT id, 'Kim & Lee', 'inquiry', '2020-01-01' FROM users WHERE email = 'fern@example.com';`
        );
        page = await client.get('/planner');
        assert.match(page.body, rest[0]);
        assert.doesNotMatch(page.body, rest[1]);

        // A wedding that is over still counts: the filters are needed to find it.
        await client.post('/planner/weddings', { name: 'Ana & Luis', wedding_date: '2020-06-06' });
        page = await client.get('/planner');
        for (const part of rest) assert.match(page.body, part);
    });

    it('lists the setup steps until they are done or the list is hidden (REQ-101)', async () => {
        const join = async (name) => {
            const client = new TestClient(app.baseUrl);
            await client.get('/register?as=planner');
            await client.post('/register', {
                as: 'planner',
                name,
                email: `${name.toLowerCase()}@example.com`,
                business_name: '',
                password: PASSWORD,
                confirm_password: PASSWORD
            });
            return client;
        };
        const idOf = async (name) =>
            (await app.pool.query('SELECT id FROM users WHERE email = $1;', [`${name.toLowerCase()}@example.com`]))
                .rows[0].id;
        const gwen = await join('Gwen');
        const gwenId = await idOf('Gwen');
        let page = await gwen.get('/planner');
        assert.match(page.body, /Set up your business/);
        assert.match(page.body, /0 of 4 done/);
        for (const href of [
            '/settings#card-business',
            '#add-client-wedding',
            '/automations',
            '/leads#inquiry-form-heading'
        ])
            assert.ok(page.body.includes(`<a href="${href}">`), href);

        await gwen.post('/planner/weddings', { name: 'Ana & Luis', wedding_date: '' });
        await gwen.get('/leads');
        await gwen.post('/leads/form', { action: 'on' });
        assert.match((await gwen.get('/planner')).body, /2 of 4 done/);

        const hal = await join('Hal');
        await hal.get('/planner');
        const hidden = await hal.post('/planner/setup/hide');
        assert.equal(hidden.location, '/planner');
        page = await hal.get('/planner');
        assert.match(page.body, /The setup list is hidden/);
        assert.doesNotMatch(page.body, /Set up your business/);
        assert.match((await gwen.get('/planner')).body, /Set up your business/, 'only for the person who hid it');

        // Every step done: the list goes away by itself.
        await app.pool.query(
            `WITH tpl AS (INSERT INTO templates (user_id, kind, name, items) VALUES ($1, 'checklist', 'Photo', '[]') RETURNING id)
             INSERT INTO automations (user_id, name, trigger, template_id) SELECT $1, 'Photo', 'vendor_booked', id FROM tpl;`,
            [gwenId]
        );
        await app.pool.query(`UPDATE users SET business_name = 'Gwen Events' WHERE id = $1;`, [gwenId]);
        const again = new TestClient(app.baseUrl);
        await again.get('/login');
        await again.post('/login', { email: 'gwen@example.com', password: PASSWORD });
        assert.doesNotMatch((await again.get('/planner')).body, /Set up your business/);
    });
});
