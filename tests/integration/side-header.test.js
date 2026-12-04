import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('side header: the menu on the left, hidden or shown', { skip: skipWithoutDb }, () => {
    let app;
    let couple;
    const q = (sql, params) => app.pool.query(sql, params);

    before(async () => {
        app = await startTestApp();
        couple = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    it('signed-in pages put the menu in a side header, shown by default, with a button to hide it', async () => {
        const page = (await couple.get('/checklist')).body;
        assert.match(page, /<header class="site-header site-header--side"/);
        assert.match(page, /<form method="post" action="\/settings\/sidebar" class="sidebar-toggle"/);
        assert.match(page, /name="collapsed" value="1"/);
        assert.match(page, /aria-expanded="true"/);
    });

    it('hiding it is remembered for the account and returns to the same page', async () => {
        const hidden = await couple.post('/settings/sidebar', { collapsed: '1', return_to: '/checklist?filter=open' });
        assert.equal(hidden.status, 302);
        assert.equal(hidden.location, '/checklist?filter=open');
        const row = (await q(`SELECT sidebar_collapsed FROM users WHERE email = 'ana@example.com';`)).rows[0];
        assert.equal(row.sidebar_collapsed, true);

        const page = (await couple.get('/checklist')).body;
        assert.match(page, /site-header--side site-header--collapsed/);
        assert.match(page, /name="collapsed" value="0"/);
        assert.match(page, /aria-expanded="false"/);

        const shown = await couple.post('/settings/sidebar', { collapsed: '0', return_to: '/budget' });
        assert.equal(shown.location, '/budget');
        assert.doesNotMatch((await couple.get('/budget')).body, /site-header--collapsed/);
    });

    it('only returns to a page of this site, and answers scripts with JSON', async () => {
        const away = await couple.post('/settings/sidebar', { collapsed: '1', return_to: 'https://example.com/' });
        assert.equal(away.location, '/');
        const response = await couple.request('/settings/sidebar', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
            body: new URLSearchParams({ _csrf: couple.csrfToken, collapsed: '0' })
        });
        assert.equal(response.status, 200);
        assert.deepEqual(JSON.parse(response.body), { collapsed: false });
    });

    it('visitors who are not signed in keep the top header', async () => {
        const visitor = new TestClient(app.baseUrl);
        assert.doesNotMatch((await visitor.get('/')).body, /site-header--side/);
        assert.notEqual((await visitor.post('/settings/sidebar', { collapsed: '1' })).location, null);
    });
});
