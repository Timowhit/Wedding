import { after, afterEach, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { TestClient, registeredClient, realFetch, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';
const CONNECT_SECRET = 'whsec_connect_test';
const ACCOUNT = 'acct_pia';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('online payments: couples pay invoices by card (CLD-033)', { skip: skipWithoutDb }, () => {
    let app;
    let planner;
    let client;
    let viewer;
    let plannerId;
    let weddingId;
    let invoiceId;
    let calls;
    const realGlobalFetch = globalThis.fetch;
    const q = (sql, params) => app.pool.query(sql, params);
    const payments = async (id = invoiceId) =>
        (
            await q(
                `SELECT kind, amount, method, stripe_session_id FROM invoice_payments WHERE invoice_id = $1 ORDER BY receipt_no;`,
                [id]
            )
        ).rows;

    /** Fakes api.stripe.com; `answers` maps "METHOD /path" to a body. */
    const fakeStripe = (answers) => {
        calls = [];
        globalThis.fetch = async (url, options = {}) => {
            const target = new URL(url);
            assert.equal(target.host, 'api.stripe.com', `unexpected request to ${target.host}`);
            const key = `${options.method ?? 'GET'} ${target.pathname}`;
            calls.push({ key, body: new URLSearchParams(String(options.body ?? '')), headers: options.headers });
            const answer = answers[key];
            assert.ok(answer, `no fake answer for ${key}`);
            return new Response(JSON.stringify(answer), {
                status: 200,
                headers: { 'content-type': 'application/json' }
            });
        };
    };

    const session = (overrides = {}) => ({
        id: 'cs_test_one',
        object: 'checkout.session',
        payment_status: 'paid',
        amount_total: 150000,
        currency: 'usd',
        metadata: { invoice_id: invoiceId, wedding_id: weddingId },
        ...overrides
    });

    const sendWebhook = async (event, secret = CONNECT_SECRET) => {
        const body = JSON.stringify(event);
        const t = Math.floor(Date.now() / 1000);
        const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
        const response = await realFetch(`${app.baseUrl}/billing/connect-webhook`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
            body,
            redirect: 'manual'
        });
        return response.status;
    };

    const invite = async (role) => {
        const tokens = async () =>
            new Set([...(await planner.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]));
        const before = await tokens();
        await planner.post('/settings/invites', { email: '', role });
        return [...(await tokens())].find((token) => !before.has(token));
    };
    const join = async (person, token) => {
        await person.get(`/invite/${token}`);
        await person.post(`/invite/${token}/accept`);
        await person.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    };

    before(async () => {
        app = await startTestApp({ STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_CONNECT_WEBHOOK_SECRET: CONNECT_SECRET });
        planner = new TestClient(app.baseUrl);
        await planner.get('/register?as=planner');
        await planner.post('/register', {
            as: 'planner',
            name: 'Pia',
            email: 'pia@example.com',
            business_name: 'Pia Plans',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        plannerId = (await q(`SELECT id FROM users WHERE email = 'pia@example.com';`)).rows[0].id;
        await planner.get('/planner');
        await planner.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: '' });
        weddingId = (await q(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).rows[0].id;
        await planner.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        const clientToken = await invite('client');
        const viewerToken = await invite('viewer');
        client = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await join(client, clientToken);
        viewer = await registeredClient(app.baseUrl, 'Vic', 'vic@example.com');
        await join(viewer, viewerToken);

        await planner.get('/invoices');
        await planner.post('/invoices', { title: 'Planning', package_id: '', issued_on: '2027-01-05' });
        invoiceId = (await q(`SELECT id FROM invoices WHERE title = 'Planning';`)).rows[0].id;
        await planner.post(`/invoices/${invoiceId}/lines`, {
            description: 'Full planning',
            quantity: '1',
            unit_price: '6000'
        });
    });
    afterEach(() => {
        globalThis.fetch = realGlobalFetch;
    });
    after(() => app?.close());

    it('no button until the planner’s Stripe account can take payments; then the couple pays as agreed', async () => {
        await client.get(`/invoices/${invoiceId}`);
        assert.doesNotMatch((await client.get(`/invoices/${invoiceId}`)).body, /\/pay"/);
        fakeStripe({});
        await client.post(`/invoices/${invoiceId}/pay`, {});
        assert.equal(calls.length, 0);
        assert.match(
            textOf((await client.get(`/invoices/${invoiceId}`)).body),
            /Please pay as agreed with your planner/
        );

        await q(`UPDATE users SET stripe_account_id = $2, stripe_charges_enabled = TRUE WHERE id = $1;`, [
            plannerId,
            ACCOUNT
        ]);
        const page = textOf((await client.get(`/invoices/${invoiceId}`)).body);
        assert.match(page, /Pay \$6,000\.00 by card/, 'no schedule: the whole balance');
        assert.doesNotMatch(
            (await planner.get(`/invoices/${invoiceId}`)).body,
            /\/pay"/,
            'the planner side has no button'
        );
    });

    it('paying opens Checkout on the planner’s account for the next installment, worked out on the server', async () => {
        await planner.post(`/invoices/${invoiceId}/installments`, {
            label: 'Deposit',
            amount: '1500',
            due_on: '2027-02-01'
        });
        await planner.post(`/invoices/${invoiceId}/installments`, {
            label: 'Final',
            amount: '4500',
            due_on: '2099-06-01'
        });
        assert.match(textOf((await client.get(`/invoices/${invoiceId}`)).body), /Pay \$1,500\.00 by card/);

        fakeStripe({
            'POST /v1/checkout/sessions': { id: 'cs_test_one', url: 'https://checkout.stripe.com/c/pay/cs_test_one' }
        });
        const started = await client.post(`/invoices/${invoiceId}/pay`, { amount: '1' });
        assert.equal(started.status, 303);
        assert.equal(started.location, 'https://checkout.stripe.com/c/pay/cs_test_one');
        const [call] = calls;
        assert.equal(call.headers['Stripe-Account'], ACCOUNT, 'a direct charge on the planner’s account');
        assert.equal(call.body.get('mode'), 'payment');
        assert.equal(call.body.get('line_items[0][price_data][unit_amount]'), '150000', 'the form’s amount is ignored');
        assert.equal(call.body.get('line_items[0][price_data][currency]'), 'usd');
        assert.equal(call.body.get('metadata[invoice_id]'), invoiceId);
        assert.equal(call.body.get('payment_intent_data[metadata][invoice_id]'), invoiceId);
        assert.equal(
            call.body.get('success_url'),
            `http://planner.test/invoices/${invoiceId}/paid?session_id={CHECKOUT_SESSION_ID}`
        );
        assert.equal(call.body.get('application_fee_amount'), null, 'no platform fee');
        assert.match(call.headers['Idempotency-Key'], /^invoice-checkout-/);
    });

    it('back from Checkout, the session is read from the planner’s account and recorded once', async () => {
        fakeStripe({ 'GET /v1/checkout/sessions/cs_test_one': session() });
        const back = await client.get(`/invoices/${invoiceId}/paid?session_id=cs_test_one`);
        assert.equal(back.location, `/invoices/${invoiceId}`);
        assert.equal(calls[0].headers['Stripe-Account'], ACCOUNT);
        assert.deepEqual(await payments(), [
            { kind: 'payment', amount: '1500.00', method: 'card', stripe_session_id: 'cs_test_one' }
        ]);
        const page = textOf((await client.get(`/invoices/${invoiceId}`)).body);
        assert.match(page, /your payment was received\. Receipt INV-0001-R1/);
        assert.match(page, /Paid \$1,500\.00/);
        assert.match(page, /Pay \$4,500\.00 by card/, 'the next installment is offered next');

        // A reload, or the webhook arriving later, records nothing more.
        await client.get(`/invoices/${invoiceId}/paid?session_id=cs_test_one`);
        assert.equal(
            await sendWebhook({
                id: 'evt_1',
                type: 'checkout.session.completed',
                account: ACCOUNT,
                data: { object: session() }
            }),
            200
        );
        assert.equal((await payments()).length, 1);
    });

    it('an unpaid, mismatched or malformed session records nothing', async () => {
        fakeStripe({
            'GET /v1/checkout/sessions/cs_test_unpaid': session({ id: 'cs_test_unpaid', payment_status: 'unpaid' }),
            'GET /v1/checkout/sessions/cs_test_other': session({
                id: 'cs_test_other',
                metadata: { invoice_id: weddingId }
            }),
            'GET /v1/checkout/sessions/cs_test_eur': session({ id: 'cs_test_eur', currency: 'eur' })
        });
        for (const id of ['cs_test_unpaid', 'cs_test_other', 'cs_test_eur']) {
            await client.get(`/invoices/${invoiceId}/paid?session_id=${id}`);
        }
        assert.match(textOf((await client.get(`/invoices/${invoiceId}`)).body), /being confirmed/);
        await client.get(`/invoices/${invoiceId}/paid?session_id=cs_${'x'.repeat(300)}`);
        await client.get(`/invoices/${invoiceId}/paid?session_id=${encodeURIComponent('cs_test/../../charges')}`);
        assert.equal(calls.length, 3, 'a malformed id is never sent to Stripe');
        assert.equal((await payments()).length, 1);
    });

    it('the Connect webhook records a paid session only from the issuing planner’s account', async () => {
        const paid = session({ id: 'cs_test_two', amount_total: 450000 });
        assert.equal(
            await sendWebhook(
                { id: 'evt_bad', type: 'checkout.session.completed', account: ACCOUNT, data: { object: paid } },
                'whsec_wrong'
            ),
            400
        );
        await sendWebhook({
            id: 'evt_2',
            type: 'checkout.session.completed',
            account: 'acct_someone',
            data: { object: paid }
        });
        assert.equal((await payments()).length, 1, 'another account’s event is ignored');
        await sendWebhook({
            id: 'evt_3',
            type: 'checkout.session.completed',
            account: ACCOUNT,
            data: { object: paid }
        });
        await sendWebhook({
            id: 'evt_3',
            type: 'checkout.session.completed',
            account: ACCOUNT,
            data: { object: paid }
        });
        assert.deepEqual(
            (await payments()).map((p) => [p.amount, p.stripe_session_id]),
            [
                ['1500.00', 'cs_test_one'],
                ['4500.00', 'cs_test_two']
            ]
        );
        const page = textOf((await client.get(`/invoices/${invoiceId}`)).body);
        assert.match(page, /Balance \$0\.00/);
        assert.doesNotMatch(page, /by card/, 'nothing left to pay');
        fakeStripe({});
        await client.post(`/invoices/${invoiceId}/pay`, {});
        assert.equal(calls.length, 0);
    });

    it('a refund made in the planner’s Stripe dashboard is recorded once, and taken off if it fails', async () => {
        const before = (await payments()).length;
        await sendWebhook({
            id: 'evt_pay_pi',
            type: 'checkout.session.completed',
            account: ACCOUNT,
            data: { object: session({ id: 'cs_test_pi', amount_total: 20000, payment_intent: 'pi_test_three' }) }
        });
        const refund = (overrides = {}) => ({
            id: 're_test_one',
            object: 'refund',
            amount: 5000,
            currency: 'usd',
            status: 'succeeded',
            payment_intent: 'pi_test_three',
            ...overrides
        });
        const refunds = async () =>
            (await payments()).filter((p) => p.kind === 'refund').map((p) => [p.amount, p.method]);

        await sendWebhook({
            id: 'evt_r0',
            type: 'refund.created',
            account: ACCOUNT,
            data: { object: refund({ status: 'pending' }) }
        });
        assert.deepEqual(await refunds(), [], 'a pending refund waits until it succeeds');
        await sendWebhook({
            id: 'evt_r1',
            type: 'refund.created',
            account: 'acct_someone',
            data: { object: refund() }
        });
        await sendWebhook({
            id: 'evt_r2',
            type: 'refund.created',
            account: ACCOUNT,
            data: { object: refund({ id: 're_test_eur', currency: 'eur' }) }
        });
        await sendWebhook({
            id: 'evt_r3',
            type: 'refund.created',
            account: ACCOUNT,
            data: { object: refund({ id: 're_test_other', payment_intent: 'pi_unknown' }) }
        });
        assert.deepEqual(await refunds(), [], 'another account, currency or payment records nothing');

        await sendWebhook({ id: 'evt_r4', type: 'refund.updated', account: ACCOUNT, data: { object: refund() } });
        await sendWebhook({ id: 'evt_r5', type: 'refund.created', account: ACCOUNT, data: { object: refund() } });
        assert.deepEqual(await refunds(), [['50.00', 'card']], 'recorded once however often Stripe reports it');
        assert.equal((await payments()).length, before + 2);
        const page = textOf((await planner.get(`/invoices/${invoiceId}`)).body);
        assert.match(page, /50\.00/);

        await sendWebhook({
            id: 'evt_r6',
            type: 'refund.failed',
            account: 'acct_someone',
            data: { object: refund({ status: 'failed' }) }
        });
        assert.equal((await refunds()).length, 1, 'only the issuing account can take a refund off');
        await sendWebhook({
            id: 'evt_r7',
            type: 'refund.failed',
            account: ACCOUNT,
            data: { object: refund({ status: 'failed' }) }
        });
        assert.deepEqual(await refunds(), [], 'a failed refund leaves the payment standing');
    });

    it('only the couple pays: the planner side is told so and viewers get a 404', async () => {
        await planner.post('/invoices', { title: 'Extras', package_id: '', issued_on: '2027-03-01' });
        const extras = (await q(`SELECT id FROM invoices WHERE title = 'Extras';`)).rows[0].id;
        await planner.post(`/invoices/${extras}/lines`, { description: 'Florals', quantity: '1', unit_price: '300' });
        fakeStripe({});
        const refused = await planner.post(`/invoices/${extras}/pay`, {});
        assert.equal(refused.status, 302);
        assert.match(textOf((await planner.get(`/invoices/${extras}`)).body), /Only the couple pays invoices online/);
        assert.equal((await viewer.post(`/invoices/${extras}/pay`, {})).status, 404);
        assert.equal(calls.length, 0);

        // A void invoice offers nothing.
        await planner.post(`/invoices/${extras}/void`, { reason: 'Cancelled' });
        assert.doesNotMatch((await client.get(`/invoices/${extras}`)).body, /\/pay"/);
        await client.post(`/invoices/${extras}/pay`, {});
        assert.equal(calls.length, 0);
    });
});
