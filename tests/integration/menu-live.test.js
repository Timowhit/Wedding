import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

/** Posts a form the way app.js sends the answer: asking for JSON. */
const sendJson = (client, path, fields) =>
    client.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams({ _csrf: client.csrfToken, ...fields })
    });

/** The opening tag of the Menu page's main form (the one that saves itself). */
const menuFormTag = (html) => html.match(/<form method="post" action="\/settings\/navigation"[^>]*>/)?.[0] ?? null;

describe('menu changes straight away or after a reload (asked on the first move)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    const storedOf = async (email) =>
        (await app.pool.query('SELECT menu_live FROM users WHERE email = $1;', [email])).rows[0].menu_live;

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana-live@example.com');
    });
    after(() => app?.close());

    it('a person who has not answered yet is asked on the page, with the question ready', async () => {
        assert.equal(await storedOf('ana-live@example.com'), null);
        const page = (await ana.get('/settings/navigation')).body;
        assert.match(menuFormTag(page), /data-nav-menu-form data-menu-live="ask"/);
        assert.match(page, /<dialog class="nav-live-dialog" data-nav-live-dialog aria-labelledby="nav-live-title"/);
        assert.match(page, /<button type="submit" name="live" value="now"[^>]*>Straight away<\/button>/);
        assert.match(page, /<button type="submit" name="live" value="reload"[^>]*>After I reload<\/button>/);
        // The choice on the page needs JavaScript (without it every Save redraws the page anyway).
        const choice = page.match(/<form method="post" action="\/settings\/navigation\/live"[^>]*>/)[0];
        assert.match(choice, /data-show-with-js hidden/);
        assert.doesNotMatch(page, /name="live" value="(now|reload)" checked/);
    });

    it('the answer is remembered on the account and the page then says which it is', async () => {
        const saved = await sendJson(ana, '/settings/navigation/live', { live: 'now' });
        assert.equal(saved.status, 200);
        assert.deepEqual(JSON.parse(saved.body), { saved: true, live: true });
        assert.equal(await storedOf('ana-live@example.com'), true);
        let page = (await ana.get('/settings/navigation')).body;
        assert.match(menuFormTag(page), /data-menu-live="now"/);
        assert.match(page, /name="live" value="now" checked/);

        // Changed later with the choice on the page, posted as a form.
        const posted = await ana.post('/settings/navigation/live', { live: 'reload' });
        assert.equal(posted.status, 302);
        assert.equal(posted.location, '/settings/navigation');
        assert.equal(await storedOf('ana-live@example.com'), false);
        page = (await ana.get('/settings/navigation')).body;
        assert.match(menuFormTag(page), /data-menu-live="reload"/);
        assert.match(page, /name="live" value="reload" checked/);
    });

    it('an unknown or missing answer changes nothing', async () => {
        const before = await storedOf('ana-live@example.com');
        for (const live of ['soon', '', 'true']) {
            const refused = await sendJson(ana, '/settings/navigation/live', { live });
            assert.equal(refused.status, 400);
            assert.equal(JSON.parse(refused.body).saved, false);
        }
        const posted = await ana.post('/settings/navigation/live', {});
        assert.equal(posted.status, 302);
        assert.equal(await storedOf('ana-live@example.com'), before);
    });

    it('the answer is each person’s own', async () => {
        const ben = await registeredClient(app.baseUrl, 'Ben', 'ben-live@example.com');
        await ben.get('/settings/navigation');
        await sendJson(ben, '/settings/navigation/live', { live: 'now' });
        assert.equal(await storedOf('ben-live@example.com'), true);
        assert.equal(await storedOf('ana-live@example.com'), false);
    });

    it('needs a signed-in person and a valid CSRF token', async () => {
        const stranger = new TestClient(app.baseUrl);
        const signedOut = await stranger.post('/settings/navigation/live', { live: 'now' });
        assert.equal(signedOut.status, 302);
        assert.match(signedOut.location, /^\/login/);

        const before = await storedOf('ana-live@example.com');
        const forged = await ana.post('/settings/navigation/live', { _csrf: 'nope', live: 'now' });
        assert.equal(forged.status, 403);
        assert.equal(await storedOf('ana-live@example.com'), before);
    });
});
