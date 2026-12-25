import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const themeOf = (body) => body.match(/<html lang="\w+" data-palette="(\w+)" data-mode="(\w+)">/)?.slice(1);

describe('colour themes', { skip: skipWithoutDb }, () => {
    let app;
    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('pages use the default theme and load the theme stylesheet', async () => {
        const couple = await registeredClient(app.baseUrl, 'Cleo', 'cleo@example.com');
        const page = await couple.get('/');
        assert.deepEqual(themeOf(page.body), ['rose', 'auto']);
        assert.match(page.body, /<link rel="stylesheet" href="\/css\/themes.css\?v=[0-9a-f]{10}">/);
        assert.match(page.body, /<link rel="stylesheet" href="\/css\/main.css\?v=[0-9a-f]{10}">/);
        assert.match(page.body, /<script src="\/js\/app.js\?v=[0-9a-f]{10}" defer>/);
    });

    it('a user saves a palette and mode in Settings', async () => {
        const couple = await registeredClient(app.baseUrl, 'Ines', 'ines@example.com');
        await couple.get('/settings');
        const saved = await couple.post('/settings/appearance', { palette: 'sage', mode: 'dark' });
        assert.equal(saved.location, '/settings#card-appearance');
        assert.deepEqual(themeOf((await couple.get('/settings')).body), ['sage', 'dark']);

        const invalid = await couple.post('/settings/appearance', { palette: 'neon', mode: 'dark' });
        assert.equal(invalid.status, 400);
    });

    it("a planner's company colours change only what the planner sees, never their clients' pages", async () => {
        const planner = await registeredClient(app.baseUrl, 'Pia', 'pia@example.com');
        const client = await registeredClient(app.baseUrl, 'Cal', 'cal@example.com');
        const ids = await app.pool.query(
            `SELECT id, email FROM users WHERE email IN ('pia@example.com', 'cal@example.com');`
        );
        const id = Object.fromEntries(ids.rows.map((row) => [row.email, row.id]));
        await app.pool.query(`UPDATE users SET account_type = 'planner' WHERE id = $1;`, [id['pia@example.com']]);
        const wedding = await app.pool.query(
            `UPDATE weddings SET planner_managed = true
             WHERE id = (SELECT wedding_id FROM wedding_members WHERE user_id = $1 AND role = 'owner')
             RETURNING id;`,
            [id['pia@example.com']]
        );
        await app.pool.query(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'client');`, [
            wedding.rows[0].id,
            id['cal@example.com']
        ]);
        await client.get('/');
        await client.post('/wedding/switch', { wedding_id: wedding.rows[0].id, return_to: '/' });
        assert.deepEqual(themeOf((await client.get('/')).body), ['rose', 'auto'], 'clients keep their own colours');

        const settings = (await planner.get('/settings')).body;
        assert.match(settings, /<legend>Company colours<\/legend>/, 'the planner picks company colours');
        assert.doesNotMatch(settings, /name="brand_palette"/, 'the second colour choice is gone');
        await planner.post('/settings/appearance', { palette: 'sage', mode: 'dark' });
        assert.deepEqual(themeOf((await planner.get('/')).body), ['sage', 'dark'], 'in their own wedding');
        assert.deepEqual(themeOf((await client.get('/')).body), ['rose', 'auto'], 'the client is unchanged');

        await client.post('/settings/appearance', { palette: 'navy', mode: 'light' });
        assert.deepEqual(themeOf((await client.get('/')).body), ['navy', 'light'], "the client's own choice applies");
        const clientSettings = (await client.get('/settings')).body;
        assert.doesNotMatch(clientSettings, /Company colours/, 'couples see their usual colour choice');

        // A posted brand palette (an old form) is ignored; the business name still saves.
        await planner.post('/settings/business', { business_name: 'Pia Events', brand_palette: 'navy' });
        const saved = await app.pool.query(`SELECT business_name, theme_palette FROM users WHERE id = $1;`, [
            id['pia@example.com']
        ]);
        assert.deepEqual(saved.rows[0], { business_name: 'Pia Events', theme_palette: 'sage' });
    });

    it("a wedding's own colours style its website only; in the app everyone keeps their own", async () => {
        const planner = await registeredClient(app.baseUrl, 'Paz', 'paz@example.com');
        await planner.post('/settings/become-planner');
        await planner.post('/settings/appearance', { palette: 'navy', mode: 'auto' });
        await app.pool.query(
            `UPDATE weddings SET theme_colors = 'a85a73-4f7a59-b8862b-p'
             WHERE id = (SELECT wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                         WHERE u.email = 'paz@example.com' AND wm.role = 'owner');`
        );
        const page = (await planner.get('/settings')).body;
        assert.deepEqual(themeOf(page), ['navy', 'auto'], 'the planner keeps their company colours');
        assert.doesNotMatch(page, /data-custom-theme/);
    });

    it('only planners can save business details', async () => {
        const couple = await registeredClient(app.baseUrl, 'Noa', 'noa@example.com');
        await couple.get('/settings');
        assert.equal((await couple.post('/settings/business', { business_name: 'X' })).status, 404);
    });

    it('offers three palettes plus your own colours, and refuses a retired palette', async () => {
        const couple = await registeredClient(app.baseUrl, 'Rui', 'rui@example.com');
        const settings = await couple.get('/settings');
        const offered = [...settings.body.matchAll(/name="palette" value="(\w+)"/g)].map((match) => match[1]);
        assert.deepEqual(offered, ['rose', 'sage', 'navy', 'custom']);

        const refused = await couple.post('/settings/appearance', { palette: 'slate', mode: 'light' });
        assert.equal(refused.status, 400);
        assert.deepEqual(themeOf((await couple.get('/settings')).body), ['rose', 'auto'], 'nothing was saved');
    });

    it('a saved retired palette shows as its successor until the migration rewrites it', async () => {
        const couple = await registeredClient(app.baseUrl, 'Sol', 'sol@example.com');
        await app.pool.query(`UPDATE users SET theme_palette = 'slate', theme_mode = 'dark' WHERE email = $1;`, [
            'sol@example.com'
        ]);
        const page = await couple.get('/settings');
        assert.deepEqual(themeOf(page.body), ['navy', 'dark']);
        assert.match(page.body, /name="palette" value="navy" checked/, 'Settings selects the successor');
    });

    it('migration 049 moves retired palettes and brands to their successors and keeps custom colours', async () => {
        await registeredClient(app.baseUrl, 'Tia', 'tia@example.com');
        await registeredClient(app.baseUrl, 'Ugo', 'ugo@example.com');
        // brand_palette was dropped by 076 (CLD-099); these old migrations ran while it existed.
        await app.pool.query(`ALTER TABLE users ADD COLUMN brand_palette TEXT;`);
        await app.pool.query(
            `UPDATE users SET theme_palette = 'champagne', brand_palette = 'slate', theme_colors = 'a85a73-4f7a59-b8862b-p'
             WHERE email = 'tia@example.com';`
        );
        await app.pool.query(
            `UPDATE users SET theme_palette = 'slate', brand_palette = 'champagne' WHERE email = 'ugo@example.com';`
        );
        const sql = await readFile(new URL('../../src/db/migrations/049_three_palettes.sql', import.meta.url), 'utf8');
        await app.pool.query(sql);
        await app.pool.query(sql); // idempotent

        const rows = await app.pool.query(
            `SELECT email, theme_palette, brand_palette, theme_colors FROM users
             WHERE email IN ('tia@example.com', 'ugo@example.com') ORDER BY email;`
        );
        assert.deepEqual(rows.rows, [
            {
                email: 'tia@example.com',
                theme_palette: 'rose',
                brand_palette: 'navy',
                theme_colors: 'a85a73-4f7a59-b8862b-p'
            },
            { email: 'ugo@example.com', theme_palette: 'navy', brand_palette: 'rose', theme_colors: null }
        ]);
    });

    it("migration 054 keeps a planner's brand palette as their own colours and leaves couples alone", async () => {
        // Accounts registered by the tests above (registration is rate-limited).
        await app.pool.query(
            `UPDATE users SET account_type = 'planner', theme_palette = 'custom', brand_palette = 'sage',
                              theme_colors = 'a85a73-4f7a59-b8862b-p'
             WHERE email = 'tia@example.com';`
        );
        await app.pool.query(
            `UPDATE users SET account_type = 'planner', theme_palette = 'navy', brand_palette = NULL
             WHERE email = 'ugo@example.com';`
        );
        await app.pool.query(
            `UPDATE users SET theme_palette = 'rose', brand_palette = 'navy' WHERE email = 'noa@example.com';`
        );
        const sql = await readFile(new URL('../../src/db/migrations/054_company_colours.sql', import.meta.url), 'utf8');
        await app.pool.query(sql);
        await app.pool.query(sql); // idempotent
        // 076 then drops it again (CLD-099).
        await app.pool.query(
            await readFile(new URL('../../src/db/migrations/076_drop_retired_columns.sql', import.meta.url), 'utf8')
        );
        const left = await app.pool.query(
            `SELECT 1 FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'brand_palette';`
        );
        assert.equal(left.rowCount, 0);

        const rows = await app.pool.query(
            `SELECT email, theme_palette, theme_colors FROM users
             WHERE email IN ('tia@example.com', 'ugo@example.com', 'noa@example.com') ORDER BY email;`
        );
        assert.deepEqual(rows.rows, [
            { email: 'noa@example.com', theme_palette: 'rose', theme_colors: null },
            { email: 'tia@example.com', theme_palette: 'sage', theme_colors: 'a85a73-4f7a59-b8862b-p' },
            { email: 'ugo@example.com', theme_palette: 'navy', theme_colors: null }
        ]);
    });
});
