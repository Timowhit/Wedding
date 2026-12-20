import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';

describe('changing the account email (CLD-030)', { skip: skipWithoutDb }, () => {
    let app;
    let email; // services/email.js, the same module the app uses
    let outbox;
    let ana;
    const q = (sql, params) => app.pool.query(sql, params);
    const emailOf = async (name) => (await q(`SELECT email FROM users WHERE display_name = $1;`, [name])).rows[0].email;
    const change = async (client, fields) => {
        await client.get('/settings');
        return client.post('/settings/email', fields);
    };

    before(async () => {
        app = await startTestApp();
        email = await import('../../src/services/email.js');
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        await registeredClient(app.baseUrl, 'Bea', 'bea@example.com');
    });
    afterEach(async () => {
        await email.settleEmails();
        email.setEmailTransport(null);
    });
    after(() => app?.close());

    it('the profile card has the form, with the current password and no autosave', async () => {
        const page = (await ana.get('/settings')).body;
        const form = page.match(/<form[^>]*action="\/settings\/email"[^>]*>[\s\S]*?<\/form>/)?.[0];
        assert.ok(form, 'the form is on the page');
        assert.doesNotMatch(form, /data-autosave/);
        assert.match(form, /name="_csrf"/);
        assert.match(form, /<label for="settings-new-email">New email<\/label>/);
        assert.match(form, /name="current_password"[^>]*autocomplete="current-password"/);
    });

    it('refuses a wrong password, a bad address, the same address and one another account has', async () => {
        const wrong = await change(ana, { email: 'new@example.com', current_password: 'not it' });
        assert.equal(wrong.status, 401);
        assert.match(wrong.body, /Your current password is not correct/);
        assert.match(wrong.body, /value="new@example.com"/, 'the typed address is kept');

        const bad = await change(ana, { email: 'not an email', current_password: PASSWORD });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /id="settings-new-email"[^>]*aria-invalid="true"/);

        const same = await change(ana, { email: 'ANA@example.com', current_password: PASSWORD });
        assert.equal(same.status, 400);
        assert.match(same.body, /That is already your email/);

        const taken = await change(ana, { email: 'Bea@Example.com', current_password: PASSWORD });
        assert.equal(taken.status, 409);
        assert.match(taken.body, /already/i);

        const missing = await change(ana, { email: 'new@example.com', current_password: '' });
        assert.equal(missing.status, 400);

        assert.equal(await emailOf('Ana'), 'ana@example.com', 'nothing changed');
    });

    it('needs a CSRF token and a signed-in, real account', async () => {
        assert.equal((await ana.post('/settings/email', { _csrf: null, email: 'x@example.com' })).status, 403);
        const stranger = new TestClient(app.baseUrl);
        const signedOut = await stranger.post('/settings/email', {
            email: 'x@example.com',
            current_password: PASSWORD
        });
        assert.equal(signedOut.status, 302);
        assert.match(signedOut.location, /\/login/);
        assert.equal(await emailOf('Ana'), 'ana@example.com');
    });

    it('changes the email, lowercased; the person signs in with the new one and the old address is told', async () => {
        outbox = [];
        email.setEmailTransport(async (message) => {
            outbox.push(message);
        });
        const changed = await change(ana, { email: '  Ana.New@Example.com ', current_password: PASSWORD });
        assert.equal(changed.status, 302);
        assert.equal(changed.location, '/settings#card-profile');
        assert.equal(await emailOf('Ana'), 'ana.new@example.com');
        assert.match((await ana.get('/settings')).body, /Signed in as ana.new@example.com/);

        await email.settleEmails();
        assert.equal(outbox.length, 1);
        assert.equal(outbox[0].to, 'ana@example.com', 'sent to the old address');
        assert.match(outbox[0].text, /changed to ana\.new@example\.com/);
        const logged = await q(`SELECT to_email, status FROM email_log WHERE kind = 'email-changed';`);
        assert.equal(logged.rows.length, 1);

        const old = new TestClient(app.baseUrl);
        await old.get('/login');
        assert.notEqual((await old.post('/login', { email: 'ana@example.com', password: PASSWORD })).status, 302);
        const fresh = new TestClient(app.baseUrl);
        await fresh.get('/login');
        assert.equal((await fresh.post('/login', { email: 'ana.new@example.com', password: PASSWORD })).status, 302);

        // The old address is free again for a new account.
        await registeredClient(app.baseUrl, 'Other Ana', 'ana@example.com');
    });

    it('works without email set up: the change saves, nothing is sent', async () => {
        const cleo = await registeredClient(app.baseUrl, 'Cleo', 'cleo@example.com');
        const changed = await change(cleo, { email: 'cleo2@example.com', current_password: PASSWORD });
        assert.equal(changed.status, 302);
        assert.equal(await emailOf('Cleo'), 'cleo2@example.com');
    });

    it('an account without a password (Google sign-in) is asked to set one first', async () => {
        const gil = await registeredClient(app.baseUrl, 'Gil', 'gil@example.com');
        await q(`UPDATE users SET password_hash = NULL, google_id = 'g-123' WHERE email = 'gil@example.com';`);
        const page = (await gil.get('/settings')).body;
        assert.doesNotMatch(page, /action="\/settings\/email"/);
        assert.match(page, /To change your email, set a password first/);
        const refused = await gil.post('/settings/email', { email: 'gil2@example.com', current_password: 'anything' });
        assert.equal(refused.status, 400);
        assert.equal(await emailOf('Gil'), 'gil@example.com');
    });
});
