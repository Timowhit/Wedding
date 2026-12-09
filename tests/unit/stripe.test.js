import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { STRIPE_API_VERSION, checkoutIdempotencyKey, createCheckoutSession } from '../../src/services/stripe.js';

const STRIPE_ENV = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: 'whsec_fake',
    STRIPE_PRICE_SOLO_MONTH: 'price_solo_m',
    STRIPE_PRICE_SOLO_YEAR: 'price_solo_y',
    STRIPE_PRICE_PROFESSIONAL_MONTH: 'price_pro_m',
    STRIPE_PRICE_PROFESSIONAL_YEAR: 'price_pro_y',
    STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
    STRIPE_PRICE_AGENCY_YEAR: 'price_agency_y'
};
const CHOICE = {
    userId: 'user-1',
    email: 'pia@example.com',
    customerId: null,
    priceId: 'price_pro_y',
    couponId: null,
    successUrl: 'https://app.test/billing?session_id={CHECKOUT_SESSION_ID}',
    cancelUrl: 'https://app.test/billing'
};
const MINUTE_MS = 60 * 1000;
const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);

describe('Stripe service: API version and Checkout idempotency', () => {
    const realFetch = globalThis.fetch;
    let saved;
    beforeEach(() => {
        saved = Object.fromEntries(Object.keys(STRIPE_ENV).map((key) => [key, process.env[key]]));
        Object.assign(process.env, STRIPE_ENV);
    });
    afterEach(() => {
        globalThis.fetch = realFetch;
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    it('pins a dated API version', () => {
        assert.match(STRIPE_API_VERSION, /^\d{4}-\d{2}-\d{2}\.[a-z]+$/);
    });

    it('gives the same key for the same choice in one window and a new one otherwise', () => {
        const body = { mode: 'subscription', client_reference_id: 'user-1', line_items: [{ price: 'price_pro_y' }] };
        const key = checkoutIdempotencyKey(body, T0);
        assert.equal(checkoutIdempotencyKey(body, T0 + MINUTE_MS), key);
        assert.notEqual(checkoutIdempotencyKey(body, T0 + 10 * MINUTE_MS), key, 'a later window starts afresh');
        assert.notEqual(
            checkoutIdempotencyKey({ ...body, line_items: [{ price: 'price_pro_m' }] }, T0),
            key,
            'another plan is another checkout'
        );
        assert.notEqual(checkoutIdempotencyKey({ ...body, client_reference_id: 'user-2' }, T0), key);
        assert.doesNotMatch(checkoutIdempotencyKey({ ...body, customer_email: 'pia@example.com' }, T0), /pia/);
    });

    it('waits and retries once when Stripe says the same request is still running (409)', async () => {
        const calls = [];
        globalThis.fetch = async (url, options) => {
            calls.push(options.headers);
            if (calls.length === 1) return new Response('{}', { status: 409 });
            return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_1' });
        };
        const url = await createCheckoutSession(CHOICE, { retryDelayMs: 0 });
        assert.equal(url, 'https://checkout.stripe.com/c/pay/cs_1');
        assert.equal(calls.length, 2);
        assert.equal(calls[1]['Idempotency-Key'], calls[0]['Idempotency-Key']);
        assert.equal(calls[0]['Stripe-Version'], STRIPE_API_VERSION);
    });

    it('does not retry other failures', async () => {
        let count = 0;
        globalThis.fetch = async () => {
            count += 1;
            return new Response('{}', { status: 400 });
        };
        await assert.rejects(createCheckoutSession(CHOICE, { retryDelayMs: 0 }), {
            reason: 'unavailable',
            status: 400
        });
        assert.equal(count, 1);
    });
});
