import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/&rsquo;|’/g, "'")
        .replace(/\s+/g, ' ');

const registerPlanner = async (baseUrl, name, email) => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: '',
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return client;
};

describe('online payments: a planner connects their Stripe account (CLD-033)', { skip: skipWithoutDb }, () => {
    let app;
    let pia;
    let piaId;
    let calls;
    const realGlobalFetch = globalThis.fetch;
    const q = (sql, params) => app.pool.query(sql, params);
    const account = async (id = piaId) =>
        (await q(`SELECT stripe_account_id, stripe_charges_enabled FROM users WHERE id = $1;`, [id])).rows[0];

    /** Fakes api.stripe.com; anything else fails loudly. `answers` maps "METHOD /path" to a body or a status. */
    const fakeStripe = (answers) => {
        calls = [];
        globalThis.fetch = async (url, options = {}) => {
            const target = new URL(url);
            assert.equal(target.host, 'api.stripe.com', `unexpected request to ${target.host}`);
            const key = `${options.method ?? 'GET'} ${target.pathname}`;
            calls.push({ key, body: new URLSearchParams(String(options.body ?? '')), headers: options.headers });
            const answer = answers[key];
            assert.ok(answer, `no fake answer for ${key}`);
            const status = answer.status ?? 200;
            return new Response(JSON.stringify(answer.body ?? answer), {
                status,
                headers: { 'content-type': 'application/json' }
            });
        };
    };

    before(async () => {
        app = await startTestApp({ STRIPE_SECRET_KEY: 'sk_test_fake' });
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        piaId = (await q(`SELECT id FROM users WHERE email = 'pia@example.com';`)).rows[0].id;
    });
    afterEach(() => {
        globalThis.fetch = realGlobalFetch;
    });
    after(() => app?.close());

    it('Settings offers to connect; connecting creates one Express account where Stripe owns fees and losses', async () => {
        const settings = textOf((await pia.get('/settings')).body);
        assert.match(settings, /Online payments/);
        assert.match(settings, /Connect Stripe/);

        fakeStripe({
            'POST /v1/accounts': { id: 'acct_pia', object: 'account' },
            'POST /v1/account_links': { url: 'https://connect.stripe.com/setup/e/acct_pia/abc' }
        });
        const started = await pia.post('/settings/payments/connect', {});
        assert.equal(started.status, 303);
        assert.equal(started.location, 'https://connect.stripe.com/setup/e/acct_pia/abc');
        const created = calls.find((call) => call.key === 'POST /v1/accounts');
        assert.equal(created.body.get('controller[fees][payer]'), 'account');
        assert.equal(created.body.get('controller[losses][payments]'), 'stripe');
        assert.equal(created.body.get('controller[stripe_dashboard][type]'), 'express');
        assert.equal(created.body.get('metadata[user_id]'), piaId);
        assert.equal(created.headers['Idempotency-Key'], `connect-account-${piaId}`);
        const link = calls.find((call) => call.key === 'POST /v1/account_links');
        assert.equal(link.body.get('account'), 'acct_pia');
        assert.equal(link.body.get('type'), 'account_onboarding');
        assert.equal(link.body.get('return_url'), 'http://planner.test/settings/payments/return');
        assert.equal(link.body.get('refresh_url'), 'http://planner.test/settings/payments/refresh');
        assert.deepEqual(await account(), { stripe_account_id: 'acct_pia', stripe_charges_enabled: false });

        // Connecting again reuses the account: only a new onboarding link.
        fakeStripe({ 'POST /v1/account_links': { url: 'https://connect.stripe.com/setup/e/acct_pia/def' } });
        await pia.post('/settings/payments/connect', {});
        assert.deepEqual(
            calls.map((call) => call.key),
            ['POST /v1/account_links']
        );
        assert.match(textOf((await pia.get('/settings')).body), /Setup not finished.*Finish setting up Stripe/);
    });

    it('back from Stripe, readiness is read from Stripe by the planner’s own account id', async () => {
        fakeStripe({ 'GET /v1/accounts/acct_pia': { id: 'acct_pia', charges_enabled: false, metadata: {} } });
        const notYet = await pia.get('/settings/payments/return?account=acct_someone_else&charges_enabled=true');
        assert.equal(notYet.status, 302);
        assert.deepEqual(
            calls.map((call) => call.key),
            ['GET /v1/accounts/acct_pia'],
            'the URL never names the account'
        );
        assert.equal((await account()).stripe_charges_enabled, false);
        assert.match(textOf((await pia.get('/settings')).body), /Stripe still needs some details/);

        fakeStripe({ 'GET /v1/accounts/acct_pia': { id: 'acct_pia', charges_enabled: true, metadata: {} } });
        await pia.get('/settings/payments/return');
        assert.equal((await account()).stripe_charges_enabled, true);
        const settings = textOf((await pia.get('/settings')).body);
        assert.match(settings, /connected and ready to take card payments/);
        assert.match(settings, /Ready to take card payments/);
        assert.doesNotMatch(settings, /Connect Stripe/);
    });

    it('an expired onboarding link sends the planner to a fresh one', async () => {
        fakeStripe({ 'POST /v1/account_links': { url: 'https://connect.stripe.com/setup/e/acct_pia/ghi' } });
        const refreshed = await pia.get('/settings/payments/refresh');
        assert.equal(refreshed.status, 303);
        assert.equal(refreshed.location, 'https://connect.stripe.com/setup/e/acct_pia/ghi');
    });

    it('a Stripe failure or a non-Stripe link keeps the planner on Settings with a message', async () => {
        const ola = await registerPlanner(app.baseUrl, 'Ola', 'ola@example.com');
        const olaId = (await q(`SELECT id FROM users WHERE email = 'ola@example.com';`)).rows[0].id;
        await ola.get('/settings');
        fakeStripe({ 'POST /v1/accounts': { status: 500, body: { error: { message: 'down' } } } });
        const failed = await ola.post('/settings/payments/connect', {});
        assert.equal(failed.status, 302);
        assert.equal(failed.location, '/settings#card-business');
        assert.match(textOf((await ola.get('/settings')).body), /Stripe could not be reached/);
        assert.equal((await account(olaId)).stripe_account_id, null);

        fakeStripe({
            'POST /v1/accounts': { id: 'acct_ola' },
            'POST /v1/account_links': { url: 'https://evil.example/setup' }
        });
        const odd = await ola.post('/settings/payments/connect', {});
        assert.equal(odd.location, '/settings#card-business', 'only a Stripe page is followed');
    });

    it('couples cannot connect, and nothing is sent to Stripe when the site has no Stripe key', async () => {
        const cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        assert.doesNotMatch((await cora.get('/settings')).body, /settings\/payments\/connect/);
        fakeStripe({});
        assert.notEqual((await cora.post('/settings/payments/connect', {})).status, 303);
        assert.equal(calls.length, 0);

        const key = process.env.STRIPE_SECRET_KEY;
        delete process.env.STRIPE_SECRET_KEY;
        try {
            const una = await registerPlanner(app.baseUrl, 'Una', 'una@example.com');
            assert.match(textOf((await una.get('/settings')).body), /Online payments are not set up on this site yet/);
            await una.post('/settings/payments/connect', {});
            assert.equal(calls.length, 0);
        } finally {
            process.env.STRIPE_SECRET_KEY = key;
        }
    });
});
