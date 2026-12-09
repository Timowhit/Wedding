import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('side header: the menu on the left, shown or minimized as the person left it', { skip: skipWithoutDb }, () => {
    let app;
    let couple;
    const openOf = async (email) =>
        (await app.pool.query(`SELECT sidebar_open FROM users WHERE email = $1;`, [email])).rows[0].sidebar_open;

    before(async () => {
        app = await startTestApp();
        couple = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    it('a new account starts with the menu minimized to the rail of group icons, its groups closed', async () => {
        assert.equal(await openOf('ana@example.com'), false);
        for (const path of ['/', '/checklist', '/budget', '/settings']) {
            const page = (await couple.get(path)).body;
            assert.match(page, /<header class="site-header site-header--side site-header--collapsed"/, path);
            assert.doesNotMatch(page, /<details class="nav-group[^"]*"[^>]* open/, `${path}: groups closed`);
            // Each group shows its icon (the rail shows only these), named by the group beside it.
            assert.match(page, /<summary class="nav-group__label" title="Planning"><svg class="nav-icon"/, path);
            assert.match(page, /<span class="nav-group__name">Planning<\/span><\/summary>/, path);
            // The rail hides the product name; the home link keeps it as its accessible name (QA-009).
            assert.match(page, /<a class="brand" href="\/" aria-label="Forever Planner">/, path);
        }
        const page = (await couple.get('/')).body;
        assert.match(page, /name="open" value="1"/);
        assert.match(page, /aria-expanded="false"\s+aria-label="Show menu"/);
    });

    it('showing the menu is saved on the account, without JavaScript too; its groups still start closed', async () => {
        const shown = await couple.post('/settings/sidebar', { open: '1', return_to: '/budget?view=all' });
        assert.equal(shown.status, 302);
        assert.equal(shown.location, '/budget?view=all', 'back to the page it was used on');
        assert.equal(await openOf('ana@example.com'), true);
        for (const path of ['/', '/guests']) {
            const page = (await couple.get(path)).body;
            assert.match(page, /<header class="site-header site-header--side"/, path);
            assert.doesNotMatch(page, /<details class="nav-group[^"]*"[^>]* open/, `${path}: groups closed`);
            assert.match(page, /name="open" value="0"/, `${path}: the button now minimizes it`);
            assert.match(page, /aria-expanded="true"\s+aria-label="Hide menu"/);
        }

        // The page's script saves it in the background and gets JSON back.
        const hidden = await couple.request('/settings/sidebar', {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ _csrf: couple.csrfToken, open: '0' }).toString()
        });
        assert.equal(hidden.status, 200);
        assert.deepEqual(JSON.parse(hidden.body), { open: false });
        assert.equal(await openOf('ana@example.com'), false);
        assert.match((await couple.get('/')).body, /site-header--collapsed/);
    });

    it('the choice needs a valid form, a local return address and a signed-in person', async () => {
        const forged = await couple.post('/settings/sidebar', { _csrf: 'forged', open: '1' });
        assert.equal(forged.status, 403);
        assert.equal(await openOf('ana@example.com'), false);

        const offsite = await couple.post('/settings/sidebar', { open: '1', return_to: '//evil.example/' });
        assert.equal(offsite.location, '/');
        await couple.post('/settings/sidebar', { open: '0' });

        const visitor = new TestClient(app.baseUrl);
        const refused = await visitor.post('/settings/sidebar', { open: '1' });
        assert.equal(refused.status, 302);
        assert.match(refused.location, /^\/login/);
    });

    it('visitors who are not signed in keep the top header', async () => {
        const visitor = new TestClient(app.baseUrl);
        assert.doesNotMatch((await visitor.get('/')).body, /site-header--side/);
    });
});
