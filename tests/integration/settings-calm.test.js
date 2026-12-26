import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-109: Settings starts with the settings; how to rearrange the page is told where that is done.

const PASSWORD = 'correct horse battery';

describe('calmer Settings (REQ-109)', { skip: skipWithoutDb }, () => {
    let app;
    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('explains dragging inside "Arrange this page", and the handles still point to it', async () => {
        const client = await registeredClient(app.baseUrl, 'Ada', 'ada@example.com');
        const { body } = await client.get('/settings');
        assert.equal(body.split('id="layout-drag-help"').length, 2, 'once on the page');
        assert.ok(body.indexOf('id="layout-drag-help"') > body.indexOf('id="arrange"'));
        assert.match(body, /data-drag-handle="card"[^>]*aria-describedby="layout-drag-help"/);
        assert.match(body, /<h1><em>Wedding<\/em> settings<\/h1>/);
    });

    it('does not speak of a wedding to a planner who has none', async () => {
        const client = new TestClient(app.baseUrl);
        await client.get('/register?as=planner');
        await client.post('/register', {
            as: 'planner',
            name: 'Pat',
            email: 'pat@example.com',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        const { body } = await client.get('/settings');
        assert.match(body, /<h1>Your <em>settings<\/em><\/h1>/);
        assert.match(body, /Manage your account and preferences\./);
        assert.doesNotMatch(body, /<h1><em>Wedding/);
    });
});
