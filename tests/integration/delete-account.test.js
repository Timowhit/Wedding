import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';

describe('deleting your own account (CLD-029)', { skip: skipWithoutDb }, () => {
    let app;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const userId = async (email) => (await one(`SELECT id FROM users WHERE email = $1;`, [email]))?.id ?? null;
    const ownWedding = async (email) =>
        (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = $1;`,
                [email]
            )
        ).wedding_id;
    const remove = async (client, fields) => {
        await client.get('/settings');
        return client.post('/settings/account/delete', fields);
    };

    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('the card asks for the email and the password, and works without JavaScript', async () => {
        const ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        const page = (await ana.get('/settings')).body;
        const form = page.match(/<form[^>]*action="\/settings\/account\/delete"[^>]*>[\s\S]*?<\/form>/)?.[0];
        assert.ok(form, 'the form is on the page');
        assert.match(form, /name="_csrf"/);
        assert.match(form, /<label for="delete-account-email">Type your email \(ana@example.com\) to confirm<\/label>/);
        assert.match(form, /name="current_password"/);
        assert.doesNotMatch(form, /data-autosave/);
    });

    it('refuses a wrong email or password, no CSRF token, and a signed-out request; nothing is deleted', async () => {
        const bo = await registeredClient(app.baseUrl, 'Bo', 'bo@example.com');
        const wrongEmail = await remove(bo, { confirm_email: 'someone@example.com', current_password: PASSWORD });
        assert.equal(wrongEmail.status, 400);
        assert.match(wrongEmail.body, /id="delete-account-email"[^>]*aria-invalid="true"/);
        assert.match(wrongEmail.body, /value="someone@example.com"/, 'the typed value is kept');

        const wrongPassword = await remove(bo, { confirm_email: 'BO@example.com', current_password: 'nope' });
        assert.equal(wrongPassword.status, 401);

        assert.equal(
            (await bo.post('/settings/account/delete', { _csrf: null, confirm_email: 'bo@example.com' })).status,
            403
        );
        const stranger = new TestClient(app.baseUrl);
        const signedOut = await stranger.post('/settings/account/delete', { confirm_email: 'bo@example.com' });
        assert.equal(signedOut.status, 302);
        assert.match(signedOut.location, /\/login/);

        assert.ok(await userId('bo@example.com'));
    });

    it('deletes the account and the weddings only they belong to, and signs them out', async () => {
        const cy = await registeredClient(app.baseUrl, 'Cy', 'cy@example.com');
        const weddingId = await ownWedding('cy@example.com');
        const id = await userId('cy@example.com');
        await q(`INSERT INTO guests (wedding_id, name) VALUES ($1, 'Grandma');`, [weddingId]);
        await q(`INSERT INTO templates (user_id, kind, name, items) VALUES ($1, 'checklist', 'Mine', '[]');`, [id]);

        const deleted = await remove(cy, { confirm_email: ' cy@example.com ', current_password: PASSWORD });
        assert.equal(deleted.status, 302);
        assert.equal(deleted.location, '/login');
        assert.match((await cy.get('/login')).body, /Your account was deleted/);
        assert.equal(await userId('cy@example.com'), null);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM weddings WHERE id = $1;`, [weddingId])).n, 0);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM guests WHERE wedding_id = $1;`, [weddingId])).n, 0);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM templates WHERE user_id = $1;`, [id])).n, 0);

        const after = await cy.get('/settings');
        assert.equal(after.status, 302, 'the old session is signed out');
        const again = new TestClient(app.baseUrl);
        await again.get('/login');
        assert.notEqual((await again.post('/login', { email: 'cy@example.com', password: PASSWORD })).status, 302);
    });

    it('the only owner of a shared wedding must hand it over first; then the others keep it', async () => {
        const di = await registeredClient(app.baseUrl, 'Di', 'di@example.com');
        await registeredClient(app.baseUrl, 'Ed', 'ed@example.com');
        const weddingId = await ownWedding('di@example.com');
        await q(`UPDATE weddings SET name = 'Di & Max' WHERE id = $1;`, [weddingId]);
        const ed = await userId('ed@example.com');
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'editor');`, [weddingId, ed]);

        const refused = await remove(di, { confirm_email: 'di@example.com', current_password: PASSWORD });
        assert.equal(refused.status, 409);
        assert.match(refused.body, /only owner of Di &amp; Max/);
        assert.ok(await userId('di@example.com'));

        await q(`UPDATE wedding_members SET role = 'owner' WHERE wedding_id = $1 AND user_id = $2;`, [weddingId, ed]);
        assert.equal((await remove(di, { confirm_email: 'di@example.com', current_password: PASSWORD })).status, 302);
        assert.equal(await userId('di@example.com'), null);
        const members = await q(`SELECT user_id FROM wedding_members WHERE wedding_id = $1;`, [weddingId]);
        assert.deepEqual(
            members.rows.map((m) => m.user_id),
            [ed],
            'the wedding stays, with Ed'
        );
    });

    it('a wedding with invoices is kept, without members, as a billing record', async () => {
        const fay = await registeredClient(app.baseUrl, 'Fay', 'fay@example.com');
        const weddingId = await ownWedding('fay@example.com');
        await q(
            `INSERT INTO invoices (wedding_id, number, title, issued_on, due_on) VALUES ($1, 1, 'Deposit', '2026-12-01', '2026-12-31');`,
            [weddingId]
        );
        const deleted = await remove(fay, { confirm_email: 'fay@example.com', current_password: PASSWORD });
        assert.equal(deleted.status, 302);
        assert.match((await fay.get('/login')).body, /kept as billing records/);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM weddings WHERE id = $1;`, [weddingId])).n, 1);
        assert.equal(
            (await one(`SELECT COUNT(*)::int AS n FROM wedding_members WHERE wedding_id = $1;`, [weddingId])).n,
            0
        );
    });

    it('refuses while the plan still charges; a plan set to end is fine', async () => {
        const gus = await registeredClient(app.baseUrl, 'Gus', 'gus@example.com');
        await q(
            `UPDATE users SET subscription_id = 'sub_1', subscription_status = 'active', cancel_at_period_end = false WHERE email = 'gus@example.com';`
        );
        const refused = await remove(gus, { confirm_email: 'gus@example.com', current_password: PASSWORD });
        assert.equal(refused.status, 409);
        assert.match(refused.body, /Cancel it in Billing first/);

        await q(`UPDATE users SET cancel_at_period_end = true WHERE email = 'gus@example.com';`);
        assert.equal((await remove(gus, { confirm_email: 'gus@example.com', current_password: PASSWORD })).status, 302);
        assert.equal(await userId('gus@example.com'), null);
    });

    it('refuses a company administrator while other planners are in the company', async () => {
        const hal = await registeredClient(app.baseUrl, 'Hal', 'hal@example.com');
        await registeredClient(app.baseUrl, 'Ivy', 'ivy@example.com');
        const [halId, ivyId] = [await userId('hal@example.com'), await userId('ivy@example.com')];
        const company = await one(`INSERT INTO agencies (name, created_by) VALUES ('Hal Co', $1) RETURNING id;`, [
            halId
        ]);
        await q(
            `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'admin'), ($1, $3, 'planner');`,
            [company.id, halId, ivyId]
        );
        const refused = await remove(hal, { confirm_email: 'hal@example.com', current_password: PASSWORD });
        assert.equal(refused.status, 409);
        assert.match(refused.body, /your company Hal Co/);
        assert.ok(await userId('hal@example.com'));
    });

    it('an account without a password (Google sign-in) confirms with the email alone', async () => {
        const jo = await registeredClient(app.baseUrl, 'Jo', 'jo@example.com');
        await q(`UPDATE users SET password_hash = NULL, google_id = 'g-jo' WHERE email = 'jo@example.com';`);
        const page = (await jo.get('/settings')).body;
        const form = page.match(/<form[^>]*action="\/settings\/account\/delete"[^>]*>[\s\S]*?<\/form>/)?.[0];
        assert.doesNotMatch(form, /name="current_password"/);
        assert.equal((await remove(jo, { confirm_email: 'jo@example.com' })).status, 302);
        assert.equal(await userId('jo@example.com'), null);
    });
});
