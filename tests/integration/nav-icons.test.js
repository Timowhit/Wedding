import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { NAV_ICON_LIMIT, NAV_ICON_MAX_BYTES } from '../../src/constants.js';

// A real 1×1 PNG and a GIF header: the server checks their first bytes.
const PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a5a00000000049454e44ae426082',
    'hex'
);
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x00\x00\x00;', 'latin1');
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');

describe('menu group icons: a library and uploads of your own', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let ben;
    const q = async (sql, params) => (await app.pool.query(sql, params)).rows;
    const iconsOf = (email) =>
        q(
            `SELECT i.id, i.name, i.content_type, i.size FROM nav_icons i JOIN users u ON u.id = i.user_id
              WHERE u.email = $1 ORDER BY i.created_at, i.id;`,
            [email]
        );
    const prefsOf = async (email) => (await q(`SELECT nav_prefs FROM users WHERE email = $1;`, [email]))[0].nav_prefs;

    /** Posts the icon upload form like a browser does. */
    const upload = async (client, { file, name = 'icon.png', type = 'image/png', csrf = true } = {}) => {
        if (!client.csrfToken) await client.get('/settings/navigation');
        const form = new FormData();
        if (csrf) form.append('_csrf', client.csrfToken);
        if (file) form.append('file', new Blob([file], { type }), name);
        return client.request('/settings/navigation/icons', { method: 'POST', body: form });
    };

    /** The menu form as it stands, with some fields changed (reads every field from the page). */
    const menuForm = async (client, changes = {}) => {
        const page = (await client.get('/settings/navigation')).body;
        const form = page.slice(page.indexOf('action="/settings/navigation" class="nav-settings"'));
        const fields = {};
        for (const [, tag] of form.slice(0, form.indexOf('</form>')).matchAll(/<input([^>]*)>/g)) {
            const name = tag.match(/name="([^"]+)"/)?.[1];
            const value = tag.match(/value="([^"]*)"/)?.[1] ?? '';
            if (!name || name === '_csrf') continue;
            if (/type="(radio|checkbox)"/.test(tag)) {
                if (/\bchecked\b/.test(tag)) fields[name] = /type="checkbox"/.test(tag) ? 'on' : value;
            } else fields[name] = value;
        }
        for (const [, name, inner] of form.matchAll(/<select[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g))
            fields[name] = inner.match(/<option value="([^"]+)"\s+selected/)?.[1];
        return { ...fields, ...changes };
    };

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        ben = await registeredClient(app.baseUrl, 'Ben', 'ben@example.com');
    });
    after(() => app?.close());

    it('each group offers the icon library, its usual icon chosen; the menu shows it', async () => {
        const page = (await ana.get('/settings/navigation')).body;
        assert.match(page, /<legend>Icon<\/legend>/);
        assert.match(page, /name="icon_money" value="wallet" checked/);
        assert.match(page, /name="icon_planning" value="list" checked/);
        assert.match(page, /name="icon_money" value="heart"(?! checked)/);
        assert.match(page, /<span class="visually-hidden">Heart<\/span>/, 'each icon is named for screen readers');
        assert.match(page, /enctype="multipart\/form-data"/);
        assert.match(page, /No icons of your own yet/);
    });

    it('choosing a library icon changes the menu on every page', async () => {
        const saved = await ana.post('/settings/navigation', await menuForm(ana, { icon_money: 'heart' }));
        assert.equal(saved.status, 302);
        assert.deepEqual((await prefsOf('ana@example.com')).icons, { money: 'heart' });
        const html = (await ana.get('/guests')).body;
        const money = html.slice(html.indexOf('title="Money"'), html.indexOf('nav-group__name">Money<'));
        assert.match(money, /<svg class="nav-icon"[^>]*><path d="M12 20s-8-4\.6/, 'the heart');
        assert.match((await ana.get('/settings/navigation')).body, /name="icon_money" value="heart" checked/);
    });

    it('an uploaded picture is checked by its content and size and kept for its owner only', async () => {
        const svg = await upload(ana, { file: SVG, name: 'icon.png', type: 'image/png' });
        assert.equal(svg.status, 400);
        assert.match(svg.body, /Use a PNG, JPEG, GIF or WebP picture/);
        assert.match(svg.body, /id="nav-icon-file"[^>]*aria-invalid="true"/);

        const big = await upload(ana, { file: Buffer.concat([PNG, Buffer.alloc(NAV_ICON_MAX_BYTES)]) });
        assert.equal(big.status, 400);
        assert.match(big.body, /too large/);

        const none = await upload(ana, {});
        assert.equal(none.status, 400);

        const forged = await upload(ana, { file: PNG, csrf: false });
        assert.equal(forged.status, 403);
        assert.deepEqual(await iconsOf('ana@example.com'), []);

        const added = await upload(ana, { file: PNG, name: 'Our rings.png' });
        assert.equal(added.status, 302);
        assert.equal(added.location, '/settings/navigation#nav-icons');
        const [icon] = await iconsOf('ana@example.com');
        assert.deepEqual(
            { ...icon, id: undefined },
            {
                id: undefined,
                name: 'Our rings',
                content_type: 'image/png',
                size: PNG.length
            }
        );

        const served = await ana.get(`/settings/navigation/icons/${icon.id}`);
        assert.equal(served.status, 200);
        assert.equal(served.headers.get('content-type'), 'image/png');
        assert.equal(served.headers.get('content-length'), String(PNG.length));
        assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
        assert.match(served.headers.get('content-security-policy'), /sandbox/);
        assert.match(served.headers.get('cache-control'), /^private/);

        // Nobody else gets it, or can delete it, by its id.
        assert.equal((await ben.get(`/settings/navigation/icons/${icon.id}`)).status, 404);
        assert.equal((await ben.post(`/settings/navigation/icons/${icon.id}/delete`)).status, 404);
        assert.equal((await ana.get('/settings/navigation/icons/not-an-id')).status, 404);
        const visitor = new TestClient(app.baseUrl);
        assert.match((await visitor.get(`/settings/navigation/icons/${icon.id}`)).location, /^\/login/);
        assert.equal((await iconsOf('ana@example.com')).length, 1);
    });

    it("a group can show the owner's own icon; another person's icon id is refused", async () => {
        const [icon] = await iconsOf('ana@example.com');
        const page = (await ana.get('/settings/navigation')).body;
        assert.match(page, new RegExp(`name="icon_day" value="${icon.id}"`));
        assert.doesNotMatch((await ben.get('/settings/navigation')).body, new RegExp(icon.id), 'not offered to Ben');

        const stolen = await ben.post('/settings/navigation', await menuForm(ben, { icon_day: icon.id }));
        assert.equal(stolen.status, 400);
        assert.match(stolen.body, /Icon for Event day/);
        assert.equal((await prefsOf('ben@example.com')).icons, undefined, 'nothing saved');

        const saved = await ana.post('/settings/navigation', await menuForm(ana, { icon_day: icon.id }));
        assert.equal(saved.status, 302);
        const html = (await ana.get('/')).body;
        assert.match(html, new RegExp(`<img class="nav-icon" src="/settings/navigation/icons/${icon.id}" alt=""`));
    });

    it('deleting an icon puts its groups back to their usual icon', async () => {
        const [icon] = await iconsOf('ana@example.com');
        const deleted = await ana.post(`/settings/navigation/icons/${icon.id}/delete`);
        assert.equal(deleted.status, 302);
        assert.deepEqual(await iconsOf('ana@example.com'), []);
        assert.deepEqual((await prefsOf('ana@example.com')).icons, { money: 'heart' }, 'the library choice stays');
        const html = (await ana.get('/')).body;
        assert.doesNotMatch(html, /\/settings\/navigation\/icons\//);
        assert.equal((await ana.get(`/settings/navigation/icons/${icon.id}`)).status, 404);
    });

    it(`one account keeps at most ${NAV_ICON_LIMIT} icons`, async () => {
        for (let n = 0; n < NAV_ICON_LIMIT; n += 1) {
            const added = await upload(ben, { file: GIF, name: `icon ${n}.gif`, type: 'image/gif' });
            assert.equal(added.status, 302, `icon ${n}`);
        }
        const over = await upload(ben, { file: GIF, name: 'one more.gif', type: 'image/gif' });
        assert.equal(over.status, 400);
        assert.match(over.body, new RegExp(`up to ${NAV_ICON_LIMIT} icons`));
        assert.equal((await iconsOf('ben@example.com')).length, NAV_ICON_LIMIT);
    });

    it('deleting the account deletes its icons', async () => {
        await q(`DELETE FROM users WHERE email = 'ben@example.com';`);
        assert.deepEqual(await iconsOf('ben@example.com'), []);
        assert.equal((await q(`SELECT count(*)::int AS n FROM nav_icons;`))[0].n, 0);
    });
});
