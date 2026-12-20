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

    it('a contact email inside a section is a link too; one that is not an email keeps the page a draft (CLD-031)', async () => {
        Object.assign(process.env, {
            LEGAL_BUSINESS_NAME: 'Forever Planner LLC',
            LEGAL_CONTACT_EMAIL: 'hello@forever.test',
            LEGAL_JURISDICTION: 'Oregon, USA'
        });
        try {
            const terms = (await new TestClient(app.baseUrl).get('/terms')).body;
            const accounts = terms.match(/<section aria-labelledby="legal-accounts">[\s\S]*?<\/section>/)[0];
            assert.match(
                accounts,
                /tell us at <a href="mailto:hello@forever\.test">hello@forever\.test<\/a> if you think/
            );

            process.env.LEGAL_CONTACT_EMAIL = 'Hello from us';
            const broken = (await new TestClient(app.baseUrl).get('/terms')).body;
            assert.doesNotMatch(broken, /mailto:/);
            assert.match(broken, /\[Contact email\]/);
            assert.match(broken, /class="notice[^"]*"[^>]*>[^<]*draft/i);
        } finally {
            for (const name of LEGAL_ENV) delete process.env[name];
        }
    });

    it('the trial length, reminder emails, Google photo and leads are stated as they work (CLD-031)', async () => {
        const visitor = new TestClient(app.baseUrl);
        const { TRIAL_DAYS } = await import('../../src/constants.js');
        assert.match((await visitor.get('/terms')).body, new RegExp(`${TRIAL_DAYS}-day free trial`));
        const privacy = (await visitor.get('/privacy')).body;
        assert.match(privacy, /on by default; turn them off in Settings/);
        assert.match(privacy, /Google profile photo/);
        assert.match(privacy, /guests and the leads from their inquiry form/);
        assert.doesNotMatch((await visitor.get('/')).body, /morning email/);

        const french = await visitor.request('/terms', { headers: { 'accept-language': 'fr' } });
        assert.match(french.body, /Informations juridiques/);
        assert.doesNotMatch(french.body, /Mentions légales|wedding planners|le droit de \[/);
        assert.match(french.body, /la juridiction suivante : \[State\/Country\]/);
    });

    it('warns at startup while the pages are a draft, naming what to set', async () => {
        const { legalDraftWarning } = await import('../../src/utils/legal.js');
        assert.match(legalDraftWarning(), /LEGAL_BUSINESS_NAME, LEGAL_CONTACT_EMAIL, LEGAL_JURISDICTION/);
        Object.assign(process.env, {
            LEGAL_BUSINESS_NAME: 'Forever Planner LLC',
            LEGAL_CONTACT_EMAIL: 'not-an-email',
            LEGAL_JURISDICTION: 'Oregon, USA'
        });
        try {
            assert.match(legalDraftWarning(), /set LEGAL_CONTACT_EMAIL \(/);
            process.env.LEGAL_CONTACT_EMAIL = 'hello@forever.test';
            assert.equal(legalDraftWarning(), null);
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
        const card = register.body.match(/<p class="hint legal-agree">[\s\S]*?<\/p>/)[0];
        assert.match(card, /agree/i);
        assert.match(card, /href="\/terms"/);
        assert.match(card, /href="\/privacy"/);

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

    it('the privacy policy names every outside service the browser reaches, and promises no deadline it cannot keep', async () => {
        const page = await new TestClient(app.baseUrl).get('/privacy');
        assert.match(page.body, /Google Fonts/);
        assert.match(page.body, /Spotify[^.]*cookies/, 'Spotify players may set their own cookies');
        assert.match(page.body, /Unsplash/);
        assert.doesNotMatch(page.body, /30 days/);
    });

    it('Google sign-up shows the terms notice before the Google button, on sign-up and sign-in', async () => {
        Object.assign(process.env, { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
        try {
            const visitor = new TestClient(app.baseUrl);
            for (const path of ['/register?as=planner', '/login']) {
                const body = (await visitor.get(path)).body;
                const agree = body.search(/class="hint legal-agree"/);
                const google = body.search(/href="\/auth\/google/);
                assert.ok(google > 0, `${path} has the Google button`);
                assert.ok(agree > 0 && agree < google, `${path} shows the notice before the Google button`);
                assert.equal(body.match(/class="hint legal-agree"/g).length, 1, `${path} shows it once`);
            }
        } finally {
            delete process.env.GOOGLE_CLIENT_ID;
            delete process.env.GOOGLE_CLIENT_SECRET;
        }
    });
});
