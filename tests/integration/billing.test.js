import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { TestClient, registeredClient, realFetch, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { STRIPE_API_VERSION } from '../../src/services/stripe.js';

const PASSWORD = 'correct horse battery';
const WEBHOOK_SECRET = 'whsec_test_secret';
const STRIPE_ENV = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_PRICE_SOLO_MONTH: 'price_solo_m',
    STRIPE_PRICE_SOLO_YEAR: 'price_solo_y',
    STRIPE_PRICE_PROFESSIONAL_MONTH: 'price_pro_m',
    STRIPE_PRICE_PROFESSIONAL_YEAR: 'price_pro_y',
    STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
    STRIPE_PRICE_AGENCY_YEAR: 'price_agency_y',
    STRIPE_COUPON_40: 'coupon_founding_40',
    STRIPE_COUPON_30: 'coupon_founding_30',
    STRIPE_COUPON_20: 'coupon_founding_20'
};
const DAY_SECONDS = 24 * 60 * 60;

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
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

/** A Stripe subscription object as the API sends it (current period on the item, as in recent API versions). */
const subscription = ({ id = 'sub_1', userId, customer = 'cus_1', price = 'price_pro_y', status = 'active' }) => ({
    id,
    object: 'subscription',
    customer,
    status,
    cancel_at_period_end: false,
    metadata: { user_id: userId },
    items: {
        data: [
            {
                current_period_end: Math.floor(Date.parse('2028-01-10T00:00:00Z') / 1000),
                price: { id: price, recurring: { interval: price.endsWith('_y') ? 'year' : 'month' } }
            }
        ]
    }
});

describe('Stripe billing: trial, plans, checkout and webhooks', { skip: skipWithoutDb }, () => {
    let app;
    let pia; // planner with a client wedding
    let piaId;
    let weddingId;
    let cora; // a couple
    let stripeCalls;
    const realGlobalFetch = globalThis.fetch;
    const q = (sql, params) => app.pool.query(sql, params);

    /** Fakes api.stripe.com; anything else fails loudly. */
    const fakeStripe = (answers = {}) => {
        stripeCalls = [];
        globalThis.fetch = async (url, options = {}) => {
            const target = new URL(url);
            assert.equal(target.host, 'api.stripe.com', `unexpected request to ${target.host}`);
            stripeCalls.push({
                path: target.pathname,
                search: target.search,
                options,
                body: String(options.body ?? '')
            });
            const answer = answers[`${options.method ?? 'GET'} ${target.pathname}`];
            assert.ok(answer, `no fake answer for ${options.method ?? 'GET'} ${target.pathname}`);
            return new Response(JSON.stringify(answer), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        };
    };

    /** Posts a webhook signed like Stripe does (or with a given signature header). */
    const sendWebhook = async (event, signature) => {
        const body = JSON.stringify(event);
        const t = Math.floor(Date.now() / 1000);
        const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex');
        const response = await realFetch(`${app.baseUrl}/billing/webhook`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'stripe-signature': signature ?? `t=${t},v1=${v1}` },
            body,
            redirect: 'manual'
        });
        return response.status;
    };

    const billingRow = async (id = piaId) =>
        (
            await q(
                `SELECT plan, billing_interval, subscription_status, stripe_customer_id, subscription_id,
                        cancel_at_period_end, to_char(current_period_end, 'YYYY-MM-DD') AS period_end
                 FROM users WHERE id = $1;`,
                [id]
            )
        ).rows[0];

    const endTrial = (id = piaId) =>
        q(`UPDATE users SET trial_ends_at = now() - interval '1 day' WHERE id = $1;`, [id]);

    before(async () => {
        app = await startTestApp(STRIPE_ENV);
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        await pia.get('/planner');
        await pia.post('/planner/weddings', { name: 'Cora and Ben', wedding_date: '' });
        piaId = (await q(`SELECT id FROM users WHERE email = 'pia@example.com';`)).rows[0].id;
        weddingId = (await q(`SELECT id FROM weddings WHERE name = 'Cora and Ben';`)).rows[0].id;
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        const coraId = (await q(`SELECT id FROM users WHERE email = 'cora@example.com';`)).rows[0].id;
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'client');`, [
            weddingId,
            coraId
        ]);
        await cora.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });

    afterEach(() => {
        globalThis.fetch = realGlobalFetch;
    });

    after(() => app?.close());

    it('a new planner gets a 14-day trial with Professional features, shown on /billing', async () => {
        const trial = (
            await q(`SELECT trial_ends_at > now() + interval '13 days' AS fresh FROM users WHERE id = $1;`, [piaId])
        ).rows[0];
        assert.equal(trial.fresh, true);
        const page = await pia.get('/billing');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /14 days left in your free trial/);
        assert.match(text, /Solo/);
        assert.match(text, /Professional/);
        assert.match(text, /Agency/);
        assert.match(text, /\$19/);
        assert.match(text, /\$390/);
        // Pia claimed founding number 1 with her first client wedding: 40% for life.
        assert.match(text, /Founding planner #1: 40% off for life/);
        // Founding Planner Program (CLD-105): her first Professional subscription starts with 30 free days.
        assert.match(text, /Your first 30 days of Professional are free/);
        assert.match(text, /Compare plans in detail/);
        assert.match(text, /Inquiry form for your own website/);
        assert.equal((await pia.get('/leads')).status, 200, 'the trial includes the lead pipeline');
        assert.equal((await pia.get('/business')).status, 200, 'the trial includes the business view');
        // Couples have no billing page.
        assert.equal((await cora.get('/billing')).status, 404);
    });

    it('after the trial, planner features are read-only; the client and couples keep working', async () => {
        await endTrial();
        assert.equal((await pia.get('/planner')).status, 200, 'pages still open');
        assert.match(textOf((await pia.get('/planner')).body), /Your free trial has ended/);

        const newWedding = await pia.post('/planner/weddings', { name: 'Dee and Eli', wedding_date: '' });
        assert.equal(newWedding.location, '/billing');
        assert.equal((await q(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Dee and Eli';`)).rows[0].n, 0);

        const lead = await pia.post('/leads', { name: 'Fay', email: '', phone: '', wedding_date: '', notes: '' });
        assert.equal(lead.location, '/billing');
        assert.equal((await pia.get('/business')).status, 200, 'a lapsed planner can still read the business view');

        await pia.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        const task = await pia.post('/checklist', {
            text: 'Planner task',
            category: 'Venue',
            due_date: '',
            priority: 'normal'
        });
        assert.equal(task.status, 302);
        assert.equal(
            (await q(`SELECT count(*)::int AS n FROM checklist_tasks WHERE text = 'Planner task';`)).rows[0].n,
            0
        );
        assert.match(textOf((await pia.get('/checklist')).body), /subscribe to make changes/i);

        // She can still take the wedding's data with her (CLD-060, owner decision 2026-12-20).
        assert.match((await pia.get('/settings')).body, /href="\/settings\/export\/wedding\.zip"/);
        const exported = await pia.get('/settings/export/wedding.zip');
        assert.equal(exported.status, 200);
        assert.equal(exported.headers.get('content-type'), 'application/zip');

        // The calendar can't be used to change a client wedding either.
        await pia.get('/calendar');
        const event = await pia.post('/calendar/events', {
            title: 'Tasting',
            starts_on: '2027-03-20',
            starts_at: '',
            ends_at: '',
            location: '',
            notes: '',
            wedding_id: weddingId
        });
        assert.equal(event.status, 400);
        assert.equal((await q(`SELECT count(*)::int AS n FROM appointments WHERE title = 'Tasting';`)).rows[0].n, 0);

        await cora.get('/checklist');
        await cora.post('/checklist', { text: 'Couple task', category: 'Venue', due_date: '', priority: 'normal' });
        assert.equal(
            (await q(`SELECT count(*)::int AS n FROM checklist_tasks WHERE text = 'Couple task';`)).rows[0].n,
            1
        );
    });

    it('a lapsed or Solo planner takes no inquiries and changes no library or business settings (CLD-021)', async () => {
        // Pia's trial ended in the test above. Her inquiry form is on, with a link couples kept.
        const key = 'k'.repeat(22);
        await q(`UPDATE users SET inquiry_key = $2, inquiry_on = true WHERE id = $1;`, [piaId, key]);
        const visitor = new TestClient(app.baseUrl);
        const inquiry = { name: 'Late couple', email: 'late.couple@example.com', fp_extra: '', website: '' };
        assert.equal((await visitor.get(`/inquire/${key}`)).status, 404, 'as if the form were off');
        assert.equal((await visitor.post(`/inquire/${key}`, inquiry)).status, 404);
        assert.equal((await q(`SELECT count(*)::int AS n FROM leads WHERE name = 'Late couple';`)).rows[0].n, 0);

        const message = { kind: 'follow_up', name: 'Lapsed note', subject: 'Hi', body: 'Hello {couple}' };
        assert.equal((await pia.post('/library/messages', message)).location, '/billing');
        assert.equal(
            (await pia.post('/settings/business', { business_name: 'Changed', monthly_hours: '' })).location,
            '/billing'
        );
        const kept = (await q(`SELECT business_name FROM users WHERE id = $1;`, [piaId])).rows[0].business_name;
        assert.notEqual(kept, 'Changed');
        assert.equal(
            (await q(`SELECT count(*)::int AS n FROM message_templates WHERE name = 'Lapsed note';`)).rows[0].n,
            0
        );
        assert.equal((await pia.get('/library')).status, 200, 'still readable');
        // The couple's own library is never limited.
        await cora.get('/library');
        assert.equal((await cora.post('/library/messages', { ...message, name: 'Couple note' })).location, '/library');

        // Solo has no lead pipeline, so no inquiry form either.
        await q(`UPDATE users SET subscription_status = 'active', plan = 'solo' WHERE id = $1;`, [piaId]);
        assert.equal((await visitor.get(`/inquire/${key}`)).status, 404);
        assert.equal((await pia.post('/library/messages', message)).location, '/library', 'Solo can write');

        // With a plan that has leads, the same link works again.
        await q(`UPDATE users SET plan = 'professional' WHERE id = $1;`, [piaId]);
        assert.equal((await visitor.get(`/inquire/${key}`)).status, 200);
        await q(
            `UPDATE users SET subscription_status = NULL, plan = NULL, inquiry_on = false WHERE id = $1;
             DELETE FROM message_templates WHERE name IN ('Lapsed note', 'Couple note');`.replaceAll('$1', `'${piaId}'`)
        );
    });

    it('Subscribe opens Stripe Checkout with the plan, the user and the founding coupon', async () => {
        fakeStripe({
            'POST /v1/checkout/sessions': { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' }
        });
        await pia.get('/billing');
        const response = await pia.post('/billing/checkout', { plan: 'professional', interval: 'year' });
        assert.equal(response.status, 303);
        assert.equal(response.location, 'https://checkout.stripe.com/c/pay/cs_test_1');

        const [call] = stripeCalls;
        assert.equal(call.options.method, 'POST');
        assert.equal(call.options.headers.Authorization, 'Bearer sk_test_fake');
        const form = new URLSearchParams(call.body);
        assert.equal(form.get('mode'), 'subscription');
        assert.equal(form.get('line_items[0][price]'), 'price_pro_y');
        assert.equal(form.get('line_items[0][quantity]'), '1');
        assert.equal(form.get('client_reference_id'), piaId);
        assert.equal(form.get('subscription_data[metadata][user_id]'), piaId);
        assert.equal(form.get('discounts[0][coupon]'), 'coupon_founding_40');
        // A founding planner's first Professional subscription starts with 30 free days (CLD-105).
        assert.equal(form.get('subscription_data[trial_period_days]'), '30');
        assert.equal(form.get('customer_email'), 'pia@example.com');
        assert.match(form.get('success_url'), /^http:\/\/planner\.test\/billing\?session_id=\{CHECKOUT_SESSION_ID\}$/);
        assert.equal(form.get('cancel_url'), 'http://planner.test/billing');
        assert.equal(call.options.headers['Stripe-Version'], STRIPE_API_VERSION);
        assert.match(call.options.headers['Idempotency-Key'], /^checkout-[0-9a-f]{64}$/);
        assert.doesNotMatch(call.options.headers['Idempotency-Key'], /pia/);

        const wrong = await pia.post('/billing/checkout', { plan: 'platinum', interval: 'year' });
        assert.equal(wrong.status, 302);
        assert.equal(wrong.location, '/billing');
        assert.equal(stripeCalls.length, 1, 'an unknown plan never reaches Stripe');

        // A second submit of the same choice reuses the key, so Stripe returns the same session
        // instead of starting a second checkout (CLD-021); another choice is a new checkout.
        await pia.post('/billing/checkout', { plan: 'professional', interval: 'year' });
        await pia.post('/billing/checkout', { plan: 'professional', interval: 'month' });
        await pia.post('/billing/checkout', { plan: 'solo', interval: 'month' });
        const solo = new URLSearchParams(stripeCalls.at(-1).body);
        assert.equal(solo.get('line_items[0][price]'), 'price_solo_m');
        assert.equal(solo.get('subscription_data[trial_period_days]'), null, 'the free days are for Professional only');
        stripeCalls.pop();
        const [first, again, monthly] = stripeCalls.map((c) => c.options.headers['Idempotency-Key']);
        assert.equal(again, first);
        assert.notEqual(monthly, first);
    });

    it('coming back from Checkout saves the subscription, after checking it is theirs', async () => {
        fakeStripe({
            'GET /v1/checkout/sessions/cs_test_1': {
                id: 'cs_test_1',
                status: 'complete',
                client_reference_id: piaId,
                customer: 'cus_pia',
                subscription: subscription({ userId: piaId, customer: 'cus_pia' })
            }
        });
        const page = await pia.get('/billing?session_id=cs_test_1');
        assert.equal(page.status, 302);
        assert.equal(page.location, '/billing');
        assert.match(stripeCalls[0].search, /expand%5B%5D=subscription|expand\[\]=subscription/);
        assert.deepEqual(await billingRow(), {
            plan: 'professional',
            billing_interval: 'year',
            subscription_status: 'active',
            stripe_customer_id: 'cus_pia',
            subscription_id: 'sub_1',
            cancel_at_period_end: false,
            period_end: '2028-01-10'
        });
        const text = textOf((await pia.get('/billing')).body);
        assert.match(text, /You’re on Professional, billed yearly/);
        assert.match(text, /Renews on/);

        // Writing works again.
        await pia.get('/planner');
        await pia.post('/planner/weddings', { name: 'Dee and Eli', wedding_date: '' });
        assert.equal((await q(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Dee and Eli';`)).rows[0].n, 1);

        // Someone else's session id changes nothing.
        const otherPlanner = await registerPlanner(app.baseUrl, 'Quinn', 'quinn@example.com');
        const quinnId = (await q(`SELECT id FROM users WHERE email = 'quinn@example.com';`)).rows[0].id;
        await otherPlanner.get('/billing?session_id=cs_test_1');
        assert.equal((await billingRow(quinnId)).subscription_status, null);
    });

    it('webhooks are verified, applied once, in order, and cancellation makes it read-only again', async () => {
        const created = Math.floor(Date.now() / 1000) + 60;
        const solo = {
            id: 'evt_downgrade',
            type: 'customer.subscription.updated',
            created,
            data: { object: subscription({ userId: piaId, customer: 'cus_pia', price: 'price_solo_m' }) }
        };
        assert.equal(await sendWebhook(solo, 't=1,v1=bad'), 400, 'a bad signature is refused');
        assert.equal((await billingRow()).plan, 'professional');

        assert.equal(await sendWebhook(solo), 200);
        assert.deepEqual([(await billingRow()).plan, (await billingRow()).billing_interval], ['solo', 'month']);
        assert.equal((await pia.get('/leads')).location, '/billing', 'Solo has no lead pipeline');
        assert.equal((await pia.get('/business')).location, '/billing', 'Solo has no business view');
        const upgrade = textOf((await pia.get('/billing')).body);
        assert.match(upgrade, /The business view is part of Professional and Agency\./, 'names the business view');
        assert.doesNotMatch(upgrade, /lead pipeline is part/, 'not the lead pipeline message');

        // An older event that arrives late is ignored; a replayed event is applied only once.
        const older = { ...solo, id: 'evt_old', created: created - 3600 };
        older.data = { object: subscription({ userId: piaId, customer: 'cus_pia', price: 'price_agency_y' }) };
        assert.equal(await sendWebhook(older), 200);
        assert.equal((await billingRow()).plan, 'solo');
        assert.equal(await sendWebhook(solo), 200);
        assert.equal(
            (await q(`SELECT count(*)::int AS n FROM stripe_events WHERE id = 'evt_downgrade';`)).rows[0].n,
            1
        );

        // A customer found by its Stripe id, without metadata.
        const pastDue = subscription({ userId: piaId, customer: 'cus_pia', price: 'price_solo_m', status: 'past_due' });
        delete pastDue.metadata.user_id;
        await sendWebhook({
            id: 'evt_past_due',
            type: 'customer.subscription.updated',
            created: created + 1,
            data: { object: pastDue }
        });
        assert.equal((await billingRow()).subscription_status, 'past_due');
        assert.match(textOf((await pia.get('/planner')).body), /payment didn’t go through/i);

        const canceled = subscription({
            userId: piaId,
            customer: 'cus_pia',
            price: 'price_solo_m',
            status: 'canceled'
        });
        await sendWebhook({
            id: 'evt_deleted',
            type: 'customer.subscription.deleted',
            created: created + 2,
            data: { object: canceled }
        });
        assert.equal((await billingRow()).subscription_status, 'canceled');
        const lead = await pia.post('/planner/weddings', { name: 'Gil and Hal', wedding_date: '' });
        assert.equal(lead.location, '/billing');

        // Unknown event types and customers are acknowledged and ignored.
        assert.equal(
            await sendWebhook({ id: 'evt_other', type: 'invoice.created', created, data: { object: {} } }),
            200
        );
        const stranger = subscription({ userId: '00000000-0000-0000-0000-000000000000', customer: 'cus_nobody' });
        assert.equal(
            await sendWebhook({
                id: 'evt_stranger',
                type: 'customer.subscription.updated',
                created,
                data: { object: stranger }
            }),
            200
        );
    });

    it('Manage billing opens the Stripe customer portal for planners who have a customer', async () => {
        fakeStripe({ 'POST /v1/billing_portal/sessions': { url: 'https://billing.stripe.com/p/session/test_1' } });
        await pia.get('/billing');
        const response = await pia.post('/billing/portal', {});
        assert.equal(response.status, 303);
        assert.equal(response.location, 'https://billing.stripe.com/p/session/test_1');
        const form = new URLSearchParams(stripeCalls[0].body);
        assert.equal(form.get('customer'), 'cus_pia');
        assert.equal(form.get('return_url'), 'http://planner.test/billing');

        const quinn = await registerPlanner(app.baseUrl, 'Quinn 2', 'quinn2@example.com');
        await quinn.get('/billing');
        const none = await quinn.post('/billing/portal', {});
        assert.equal(none.location, '/billing');
        assert.equal(stripeCalls.length, 1);
    });

    it('without Stripe settings nobody is locked out and Billing says it is not set up', async () => {
        const saved = process.env.STRIPE_SECRET_KEY;
        delete process.env.STRIPE_SECRET_KEY;
        try {
            await pia.get('/planner');
            await pia.post('/planner/weddings', { name: 'Ivy and Jo', wedding_date: '' });
            assert.equal((await q(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Ivy and Jo';`)).rows[0].n, 1);
            assert.match(textOf((await pia.get('/billing')).body), /Billing isn’t set up yet/);
            assert.equal(
                await sendWebhook({ id: 'evt_x', type: 'invoice.created', created: 1, data: { object: {} } }),
                404
            );
        } finally {
            process.env.STRIPE_SECRET_KEY = saved;
        }
    });

    it('founding numbers stop at 100; later planners still get the 14-day trial', async () => {
        await q(`UPDATE founding_counter SET next_number = 101;`);
        const late = await registerPlanner(app.baseUrl, 'Late', 'late@example.com');
        await late.get('/planner');
        await late.post('/planner/weddings', { name: 'Kai and Lu', wedding_date: '' });
        assert.equal(
            (await q(`SELECT founding_number FROM users WHERE email = 'late@example.com';`)).rows[0].founding_number,
            null
        );
        assert.doesNotMatch(textOf((await late.get('/billing')).body), /Founding planner/);
        const trialDays = (
            await q(
                `SELECT round(extract(epoch FROM trial_ends_at - now()) / $1) AS days FROM users WHERE email = 'late@example.com';`,
                [DAY_SECONDS]
            )
        ).rows[0];
        assert.equal(Number(trialDays.days), 14);
    });

    describe('review fixes', () => {
        const idOf = async (email) => (await q('SELECT id FROM users WHERE email = $1;', [email])).rows[0].id;
        const nowSeconds = () => Math.floor(Date.now() / 1000);
        const subscribeByWebhook = (id, userId, { sub = 'sub_live', customer, price = 'price_solo_m' } = {}) =>
            sendWebhook({
                id,
                type: 'customer.subscription.updated',
                created: nowSeconds() - 5,
                data: { object: subscription({ id: sub, userId, customer, price }) }
            });

        it('an unfinished Checkout session, or one for an old subscription, never replaces the live one', async () => {
            const rae = await registerPlanner(app.baseUrl, 'Rae', 'rae@example.com');
            const raeId = await idOf('rae@example.com');
            assert.equal(await subscribeByWebhook('evt_rae_live', raeId, { customer: 'cus_rae' }), 200);
            const live = await billingRow(raeId);
            assert.equal(live.subscription_id, 'sub_live');

            fakeStripe({
                'GET /v1/checkout/sessions/cs_open': {
                    id: 'cs_open',
                    status: 'open',
                    client_reference_id: raeId,
                    customer: 'cus_rae',
                    subscription: null
                },
                'GET /v1/checkout/sessions/cs_old': {
                    id: 'cs_old',
                    status: 'complete',
                    client_reference_id: raeId,
                    customer: 'cus_rae',
                    subscription: subscription({
                        id: 'sub_old',
                        userId: raeId,
                        customer: 'cus_rae',
                        status: 'canceled'
                    })
                }
            });
            await rae.get('/billing?session_id=cs_open');
            assert.deepEqual(await billingRow(raeId), live, 'a session without a subscription changes nothing');
            await rae.get('/billing?session_id=cs_old');
            assert.deepEqual(await billingRow(raeId), live, 'an old subscription does not replace the live one');

            await sendWebhook({
                id: 'evt_rae_old',
                type: 'customer.subscription.deleted',
                created: nowSeconds(),
                data: {
                    object: subscription({ id: 'sub_old', userId: raeId, customer: 'cus_rae', status: 'canceled' })
                }
            });
            assert.deepEqual(await billingRow(raeId), live, 'a webhook for an old subscription is ignored');

            // A subscription Stripe still holds (unpaid) is fixed in the portal, not paid for twice.
            await q(`UPDATE users SET subscription_status = 'unpaid' WHERE id = $1;`, [raeId]);
            fakeStripe({});
            await rae.get('/billing');
            const again = await rae.post('/billing/checkout', { plan: 'solo', interval: 'month' });
            assert.equal(again.location, '/billing');
            assert.equal(stripeCalls.length, 0);
        });

        it('two reports in the same second are settled by reading the subscription from Stripe (CLD-021)', async () => {
            // Made directly: signing up again here would use up the sign-up rate limit the later tests need.
            const tiaId = (
                await q(
                    `INSERT INTO users (email, display_name, account_type) VALUES ('tia@example.com', 'Tia', 'planner') RETURNING id;`
                )
            ).rows[0].id;
            const second = nowSeconds() + 120;
            const event = (id, status) => ({
                id,
                type: 'customer.subscription.updated',
                created: second,
                data: {
                    object: subscription({
                        id: 'sub_tia',
                        userId: tiaId,
                        customer: 'cus_tia',
                        price: 'price_solo_m',
                        status
                    })
                }
            });
            // Stripe sent "past_due" after "active", in the same second, and they arrive the other way round.
            fakeStripe({});
            assert.equal(await sendWebhook(event('evt_tia_due', 'past_due')), 200);
            assert.equal(stripeCalls.length, 0, 'the first report is applied without asking Stripe');
            fakeStripe({
                'GET /v1/subscriptions/sub_tia': subscription({
                    id: 'sub_tia',
                    userId: tiaId,
                    customer: 'cus_tia',
                    price: 'price_solo_m',
                    status: 'past_due'
                })
            });
            assert.equal(await sendWebhook(event('evt_tia_active', 'active')), 200);
            assert.deepEqual(
                stripeCalls.map((call) => call.path),
                ['/v1/subscriptions/sub_tia']
            );
            assert.equal(
                (await billingRow(tiaId)).subscription_status,
                'past_due',
                "Stripe's answer wins, not arrival order"
            );

            // When Stripe cannot be read, the event is applied as before rather than lost.
            globalThis.fetch = async () =>
                new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
            const later = { ...event('evt_tia_unreachable', 'active'), created: second + 1 };
            assert.equal(await sendWebhook(later), 200);
            assert.equal((await billingRow(tiaId)).subscription_status, 'active');
            const tied = { ...event('evt_tia_tied', 'canceled'), created: second + 1 };
            assert.equal(await sendWebhook(tied), 200);
            assert.equal((await billingRow(tiaId)).subscription_status, 'canceled');
        });

        it('an active subscription on a price the app does not know still lets the planner work', async () => {
            const sam = await registerPlanner(app.baseUrl, 'Sam', 'sam@example.com');
            const samId = await idOf('sam@example.com');
            await endTrial(samId);
            await subscribeByWebhook('evt_sam', samId, { customer: 'cus_sam', price: 'price_legacy' });
            await sam.get('/planner');
            await sam.post('/planner/weddings', { name: 'Mo and Ned', wedding_date: '' });
            assert.equal((await q(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Mo and Ned';`)).rows[0].n, 1);
        });

        it('a planner whose plan ended cannot start or take over weddings, but can still open them', async () => {
            const tess = await registerPlanner(app.baseUrl, 'Tess', 'tess@example.com');
            const tessId = await idOf('tess@example.com');
            await tess.get('/planner');
            await tess.post('/planner/weddings', { name: 'Uma and Vic', wedding_date: '' });
            const umaId = (await q(`SELECT id FROM weddings WHERE name = 'Uma and Vic';`)).rows[0].id;
            await endTrial(tessId);

            await tess.get('/planner');
            const own = await tess.post('/weddings', { name: 'Tess own wedding', wedding_date: '' });
            assert.equal(own.location, '/billing');
            assert.equal(
                (await q(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Tess own wedding';`)).rows[0].n,
                0
            );

            const opened = await tess.post(`/planner/weddings/${umaId}/open`, {});
            assert.equal(opened.location, '/');

            const wren = await registeredClient(app.baseUrl, 'Wren', 'wren@example.com');
            const wrenWedding = (
                await q(`SELECT wedding_id FROM wedding_members WHERE user_id = $1;`, [await idOf('wren@example.com')])
            ).rows[0].wedding_id;
            await wren.get('/settings');
            await wren.post('/settings/handover', { email: '', confirm: 'yes' });
            const token = (
                await q(`SELECT token FROM wedding_invites WHERE role = 'planner' AND wedding_id = $1;`, [wrenWedding])
            ).rows[0].token;
            await tess.get(`/invite/${token}`);
            const accepted = await tess.post(`/invite/${token}/accept`, {});
            assert.equal(accepted.location, '/billing');
            assert.equal(
                (
                    await q(`SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id = $1 AND user_id = $2;`, [
                        wrenWedding,
                        tessId
                    ])
                ).rows[0].n,
                0
            );
        });

        it('a founding discount is fixed when the number is claimed, and kept', async () => {
            assert.equal((await q(`SELECT founding_pct FROM users WHERE id = $1;`, [piaId])).rows[0].founding_pct, 40);

            await q(`UPDATE founding_counter SET next_number = 21;`);
            const xia = await registerPlanner(app.baseUrl, 'Xia', 'xia@example.com');
            await xia.get('/planner');
            await xia.post('/planner/weddings', { name: 'Yan and Zed', wedding_date: '' });
            const row = (await q(`SELECT founding_number, founding_pct FROM users WHERE email = 'xia@example.com';`))
                .rows[0];
            assert.deepEqual(row, { founding_number: 21, founding_pct: 30 });
            assert.match(textOf((await xia.get('/billing')).body), /Founding planner #21: 30% off for life/);

            // A number from before the tiers keeps the 40% it was promised.
            const quinn = new TestClient(app.baseUrl);
            await quinn.get('/login');
            await quinn.post('/login', { email: 'quinn@example.com', password: PASSWORD });
            await q(`UPDATE users SET founding_number = 150, founding_pct = 40 WHERE email = 'quinn@example.com';`);
            assert.match(textOf((await quinn.get('/billing')).body), /Founding planner #150: 40% off for life/);
            fakeStripe({ 'POST /v1/checkout/sessions': { id: 'cs_x', url: 'https://checkout.stripe.com/c/pay/cs_x' } });
            await quinn.post('/billing/checkout', { plan: 'solo', interval: 'month' });
            assert.equal(new URLSearchParams(stripeCalls[0].body).get('discounts[0][coupon]'), 'coupon_founding_40');
        });
    });
});
