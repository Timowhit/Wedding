import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('side header: the menu on the left, minimized on every page', { skip: skipWithoutDb }, () => {
    let app;
    let couple;

    before(async () => {
        app = await startTestApp();
        couple = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    it('every signed-in page starts with the menu minimized to the rail, its groups closed', async () => {
        for (const path of ['/', '/checklist', '/budget', '/settings']) {
            const page = (await couple.get(path)).body;
            assert.match(page, /<header class="site-header site-header--side site-header--collapsed"/, path);
            assert.doesNotMatch(page, /<details class="nav-group[^"]*"[^>]* open/, `${path}: groups closed`);
        }
    });

    it('the menu opens without JavaScript through a link to it, and closes the same way; nothing is saved', async () => {
        const page = (await couple.get('/checklist')).body;
        assert.match(
            page,
            /<a href="#site-nav" class="sidebar-toggle__button sidebar-toggle__open"[^>]* aria-controls="site-nav"/
        );
        assert.match(
            page,
            /<a href="#main-content" class="sidebar-toggle__button sidebar-toggle__close"[^>]* aria-controls="site-nav"/
        );
        assert.doesNotMatch(page, /action="\/settings\/sidebar"/);
        assert.equal((await couple.post('/settings/sidebar', { collapsed: '0' })).status, 404);

        // The CSS that opens it for the targeted nav, so it works with no script at all.
        const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8');
        assert.match(css, /\.site-header--collapsed:not\(:has\(\.site-nav:target\)\)/);
    });

    it('the old saved choice is gone from the database (CLD-039)', async () => {
        const { rows } = await app.pool.query(
            `SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'sidebar_collapsed';`
        );
        assert.deepEqual(rows, []);
    });

    it('visitors who are not signed in keep the top header', async () => {
        const visitor = new TestClient(app.baseUrl);
        assert.doesNotMatch((await visitor.get('/')).body, /site-header--side/);
    });
});
