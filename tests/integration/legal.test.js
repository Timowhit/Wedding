import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const LEGAL_ENV = ['LEGAL_BUSINESS_NAME', 'LEGAL_CONTACT_EMAIL', 'LEGAL_JURISDICTION'];

describe('terms, privacy and the pricing section', { skip: skipWithoutDb }, () => {
    let app;
    before(async () => {
        for (const name of LEGAL_ENV) delete process.env[name];
        app = await startTestApp();
    });
    after(() => app?.close());

    it('Terms and Privacy are public, with placeholders and a draft notice until they are filled in', async () => {
        const visitor = new TestClient(app.baseUrl);
        for (const path of ['/terms', '/privacy']) {
            const page = await visitor.get(path);
            assert.equal(page.status, 200, path);
            assert.match(page.body, /\[Business name\]/);
            assert.match(page.body, /\[Contact email\]/);
            assert.match(page.body, /class="notice[^"]*"[^>]*>[^<]*draft/i, `${path} says it is a draft`);
            assert.match(page.body, /<h1/);
        }
        assert.match((await visitor.get('/terms')).body, /\[State\/Country\]/);
        assert.match((await visitor.get('/terms')).body, /14-day/);
        assert.match((await visitor.get('/privacy')).body, /Stripe/);
    });

    it('fills in the business details from the settings and drops the draft notice', async () => {
        Object.assign(process.env, {
            LEGAL_BUSINESS_NAME: 'Forever Planner LLC',
            LEGAL_CONTACT_EMAIL: 'hello@forever.test',
            LEGAL_JURISDICTION: 'Oregon, USA'
        });
        try {
            const page = await new TestClient(app.baseUrl).get('/terms');
            assert.match(page.body, /Forever Planner LLC/);
            assert.match(page.body, /href="mailto:hello@forever\.test"/);
            assert.match(page.body, /Oregon, USA/);
            assert.doesNotMatch(page.body, /\[Business name\]/);
            assert.doesNotMatch(page.body, /draft/i);
        } finally {
            for (const name of LEGAL_ENV) delete process.env[name];
        }
    });

    it('every page links to both in the footer, and sign-up mentions them', async () => {
        const visitor = new TestClient(app.baseUrl);
        for (const path of ['/', '/login', '/terms']) {
            const page = await visitor.get(path);
            assert.match(page.body, /<footer[\s\S]*href="\/terms"[\s\S]*<\/footer>/, path);
            assert.match(page.body, /<footer[\s\S]*href="\/privacy"[\s\S]*<\/footer>/, path);
        }
        const register = await visitor.get('/register?as=planner');
        const form = register.body.match(/<form method="post" action="\/register"[\s\S]*?<\/form>/)[0];
        assert.match(form, /agree/i);
        assert.match(form, /href="\/terms"/);
        assert.match(form, /href="\/privacy"/);

        const member = await registeredClient(app.baseUrl, 'Mia', 'mia@example.com');
        assert.equal((await member.get('/privacy')).status, 200, 'signed-in people can read them too');
    });

    it('is translated', async () => {
        const page = await new TestClient(app.baseUrl).request('/privacy', { headers: { 'accept-language': 'es' } });
        assert.match(page.body, /<html lang="es"/);
        assert.match(page.body, /Política de <em>privacidad<\/em>/);
    });

    it('the landing page leads with outcomes and shows the plans and their prices', async () => {
        const page = await new TestClient(app.baseUrl).get('/');
        assert.match(page.body, /aria-labelledby="outcomes-heading"/);
        const pricing = page.body.match(/<section[^>]*id="pricing"[\s\S]*?<\/section>/)?.[0];
        assert.ok(pricing, 'a pricing section');
        for (const text of [
            'Solo',
            'Professional',
            'Agency',
            '\\$19',
            '\\$39',
            '\\$79',
            '\\$390',
            '14-day free trial'
        ]) {
            assert.match(pricing, new RegExp(text), text);
        }
        assert.match(pricing, /href="\/register\?as=planner"/);
        assert.doesNotMatch(pricing, /action="\/billing/, 'visitors are not sent to checkout');
    });
});
