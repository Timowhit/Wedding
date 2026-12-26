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
});
