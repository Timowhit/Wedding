import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-104: the Automations page also lists what already runs by itself, with its state and a link.

const STRIPE_ENV = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    STRIPE_PRICE_SOLO_MONTH: 'price_solo_m',
    STRIPE_PRICE_SOLO_YEAR: 'price_solo_y',
    STRIPE_PRICE_PROFESSIONAL_MONTH: 'price_pro_m',
    STRIPE_PRICE_PROFESSIONAL_YEAR: 'price_pro_y',
    STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
    STRIPE_PRICE_AGENCY_YEAR: 'price_agency_y'
};
const PASSWORD = 'correct horse battery';

/** The "already runs by itself" card, as the text a person reads. */
const builtInCard = (html) => {
    const card = html.match(/<section class="card" aria-labelledby="built-in-heading">[\s\S]*?<\/section>/)?.[0] ?? '';
    return card.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
};

describe('what already runs by itself, on Automations (REQ-104)', { skip: skipWithoutDb }, () => {
    let app;
    let pat;
    let quinn;
    const q = (sql, params) => app.pool.query(sql, params);
    const register = async (name) => {
        const client = new TestClient(app.baseUrl);
        const email = `${name.toLowerCase()}@example.com`;
        await client.get('/register?as=planner');
        await client.post('/register', { as: 'planner', name, email, password: PASSWORD, confirm_password: PASSWORD });
        return client;
    };
    const card = async (client) => builtInCard((await client.get('/automations')).body);

    before(async () => {
        app = await startTestApp();
        pat = await register('Pat');
        quinn = await register('Quinn');
    });
    after(() => app?.close());

    it('lists each with its state for a new planner', async () => {
        const text = await card(pat);
        assert.match(text, /Tasks for booked vendors On .*Deposit, Final payment, Arrival time/);
        assert.match(text, /Template for new client weddings Off /);
        assert.match(text, /Reminder emails On Every morning, 7 days ahead/);
        assert.match(text, /Email notifications On /);
        assert.match(text, /Email is not set up on this site yet/, 'email is off in tests, and the page says so');
    });

    it('links to places that exist on the pages where they are changed', async () => {
        const page = (await pat.get('/automations')).body;
        const settings = (await pat.get('/settings')).body;
        for (const id of ['card-vendorTasks', 'reminders-heading', 'notifications-heading']) {
            assert.ok(page.includes(`href="/settings#${id}"`), `links to ${id}`);
            assert.ok(settings.includes(`id="${id}"`), `Settings has ${id}`);
        }
        assert.ok(page.includes('href="/templates#wedding-templates-heading"'));
        assert.ok((await pat.get('/templates')).body.includes('id="wedding-templates-heading"'));
    });

    it('follows changes saved elsewhere, for that planner only', async () => {
        await pat.get('/settings');
        const saved = await pat.post('/settings/vendor-tasks', {
            task_deposit_text: '',
            task_deposit_days: '',
            task_finalPayment_on: 'on',
            task_finalPayment_text: '',
            task_finalPayment_days: '',
            task_confirmArrival_text: '',
            task_confirmArrival_days: ''
        });
        assert.equal(saved.location, '/settings#card-vendorTasks');
        await pat.get('/settings');
        await pat.post('/settings/reminders', { reminder_days: '7', reminder_frequency: 'daily' }); // box unticked
        const { rows } = await q(
            `INSERT INTO templates (user_id, kind, name, items)
             SELECT id, 'wedding', 'Classic <b>day</b>', '{"checklist": []}'::jsonb FROM users
             WHERE email = 'pat@example.com' RETURNING id;`
        );
        await pat.get('/templates');
        await pat.post(`/templates/${rows[0].id}/default`, { default: 'on' });

        const page = (await pat.get('/automations')).body;
        const text = builtInCard(page);
        assert.match(text, /Tasks for booked vendors On [^:]*: Final payment\./);
        assert.match(text, /Reminder emails Off /);
        assert.match(text, /Template for new client weddings On /);
        assert.ok(page.includes('Classic &lt;b&gt;day&lt;/b&gt;'), 'the name is escaped');

        const other = await card(quinn);
        assert.match(other, /Deposit, Final payment, Arrival time/);
        assert.match(other, /Reminder emails On /);
        assert.doesNotMatch(other, /Classic/);
    });

    it("shows each of the planner's own rules as on or off", async () => {
        await quinn.get('/automations');
        await quinn.post('/automations/ready-made', { starter: 'florist' });
        const yours = async () =>
            (await quinn.get('/automations')).body
                .match(/aria-labelledby="automations-heading">[\s\S]*?<\/section>/)[0]
                .replace(/<[^>]+>/g, ' ')
                .replace(/\s+/g, ' ');
        assert.match(await yours(), /Florist booked On /);
        const { rows } = await q('SELECT id FROM automations;');
        await quinn.post(`/automations/${rows[0].id}/toggle`, { enabled: 'off' });
        assert.match(await yours(), /Florist booked Off /);
    });

    describe('with plans on (REQ-113)', () => {
        let sol; // on Solo
        const RULE_FORMS = /action="\/automations/;
        const setPlan = (name, plan) =>
            q(
                `UPDATE users SET plan = $2, subscription_status = 'active', trial_ends_at = NOW() - INTERVAL '1 day'
                 WHERE email = $1;`,
                [`${name}@example.com`, plan]
            );

        before(async () => {
            sol = await register('Sol');
            await setPlan('sol', 'solo');
            Object.assign(process.env, STRIPE_ENV);
        });
        after(() => {
            for (const key of Object.keys(STRIPE_ENV)) delete process.env[key];
        });

        it('a Solo planner sees the list and how to get rules, but no rule controls', async () => {
            const page = await sol.get('/automations');
            assert.equal(page.status, 200);
            const text = builtInCard(page.body);
            assert.match(text, /Tasks for booked vendors On /);
            assert.match(text, /Template for new client weddings Off /);
            assert.match(text, /Reminder emails On /);
            assert.match(text, /Email notifications On /);
            assert.match(
                page.body,
                /Making your own automations is part of Professional and Agency\. <a href="\/billing">/
            );
            assert.doesNotMatch(page.body, RULE_FORMS);
            assert.doesNotMatch(page.body, /id="(starters|automations|automation-runs)-heading"/);
        });

        it('a Solo planner can open every page the list links to', async () => {
            const settings = await sol.get('/settings');
            for (const id of ['card-vendorTasks', 'reminders-heading', 'notifications-heading']) {
                assert.ok(settings.body.includes(`id="${id}"`), `Settings has ${id}`);
            }
            assert.ok((await sol.get('/templates')).body.includes('id="wedding-templates-heading"'));
        });

        it('a Solo planner reads it in every language', async () => {
            const expected = {
                es: /Lo que ya funciona solo[\s\S]*Crear tus propias automatizaciones/,
                fr: /Ce qui fonctionne déjà tout seul[\s\S]*Créer vos propres automatisations/,
                pt: /O que já funciona sozinho[\s\S]*Criar suas próprias automações/
            };
            try {
                for (const [language, pattern] of Object.entries(expected)) {
                    await q(`UPDATE users SET language = $1 WHERE email = 'sol@example.com';`, [language]);
                    assert.match((await sol.get('/automations')).body, pattern, language);
                }
            } finally {
                await q(`UPDATE users SET language = 'en' WHERE email = 'sol@example.com';`);
            }
        });

        it('Professional and Agency planners keep the full page', async () => {
            for (const plan of ['professional', 'agency']) {
                await setPlan('quinn', plan);
                const { body } = await quinn.get('/automations');
                assert.match(body, RULE_FORMS, plan);
                assert.match(body, /id="built-in-heading"/, plan);
                assert.doesNotMatch(body, /Making your own automations is part of/, plan);
            }
        });

        it('couples and signed-out visitors still cannot open it', async () => {
            const couple = new TestClient(app.baseUrl);
            await couple.get('/register');
            await couple.post('/register', {
                name: 'Cora',
                email: 'cora@example.com',
                password: PASSWORD,
                confirm_password: PASSWORD
            });
            assert.equal((await couple.get('/settings')).status, 200, 'signed in');
            assert.equal((await couple.get('/automations')).status, 404);
            assert.equal((await new TestClient(app.baseUrl).get('/automations')).location, '/login');
        });
    });
});
