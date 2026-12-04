import { createHmac, timingSafeEqual } from 'node:crypto';
import { BILLING_INTERVALS, PLANS } from '../constants.js';
import { ServiceError, fetchJson } from './http.js';

/**
 * Stripe Billing over its REST API: Checkout for new subscriptions, the customer portal for
 * changes and cancelling, and signed webhooks for what happens later. Stripe is the source of
 * truth; the app keeps a copy of each planner's subscription (models/billing.js).
 */

const API_URL = 'https://api.stripe.com/v1';
// Stripe's hosted pages (Checkout and the customer portal), built so they don't read as i18n keys.
const STRIPE_PAGE_HOSTS = ['checkout', 'billing'].map((name) => `${name}.stripe.com`);
// Stripe's own default: a signed event older than five minutes may be a replay.
const SIGNATURE_TOLERANCE_SECONDS = 5 * 60;
const MS_PER_SECOND = 1000;

const priceEnvName = (plan, interval) => `STRIPE_PRICE_${plan.toUpperCase()}_${interval.toUpperCase()}`;

/**
 * Billing works only with the secret key, the webhook secret and a price for every plan and period.
 * @returns {boolean}
 */
const isStripeConfigured = () =>
    Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_WEBHOOK_SECRET) &&
    PLANS.every((plan) => BILLING_INTERVALS.every((interval) => process.env[priceEnvName(plan, interval)]));

/**
 * @param {string} plan
 * @param {string} interval
 * @returns {string|null} The Stripe price id for a plan and period, if configured.
 */
const priceIdFor = (plan, interval) =>
    PLANS.includes(plan) && BILLING_INTERVALS.includes(interval)
        ? (process.env[priceEnvName(plan, interval)] ?? null)
        : null;

/**
 * The plan and period a Stripe price id stands for (the reverse of priceIdFor).
 * @param {string} priceId
 * @returns {{plan: string, interval: string}|null}
 */
const planForPrice = (priceId) => {
    for (const plan of PLANS) {
        for (const interval of BILLING_INTERVALS) {
            if (priceId && process.env[priceEnvName(plan, interval)] === priceId) return { plan, interval };
        }
    }
    return null;
};

/**
 * @param {number} pct - A founding discount (40, 30 or 20).
 * @returns {string|null} The Stripe coupon id for it, if one is configured.
 */
const couponFor = (pct) => (pct > 0 ? (process.env[`STRIPE_COUPON_${pct}`] ?? null) : null);

/** Encodes nested objects the way Stripe's API reads form bodies: a[b][0][c]=value. */
const toForm = (values, prefix = '', form = new URLSearchParams()) => {
    for (const [key, value] of Object.entries(values)) {
        if (value === undefined || value === null) continue;
        const name = prefix ? `${prefix}[${key}]` : key;
        if (typeof value === 'object') toForm(value, name, form);
        else form.append(name, String(value));
    }
    return form;
};

const callStripe = (path, { method = 'GET', body, query } = {}) => {
    if (!isStripeConfigured()) throw new ServiceError('not-configured', 'Stripe settings are missing');
    const search = query ? `?${toForm(query)}` : '';
    return fetchJson(`${API_URL}${path}${search}`, {
        method,
        headers: {
            Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: body ? toForm(body).toString() : undefined
    });
};

/** Keeps a redirect target only when it is Stripe's own https page. */
const stripePageUrl = (url) => {
    try {
        const parsed = new URL(String(url));
        return parsed.protocol === 'https:' && STRIPE_PAGE_HOSTS.includes(parsed.hostname) ? parsed.href : null;
    } catch {
        return null;
    }
};

/**
 * Starts a Stripe Checkout session for a subscription.
 * @param {{userId: string, email: string, customerId: string|null, priceId: string, couponId: string|null, successUrl: string, cancelUrl: string}} options
 * @returns {Promise<string>} The Checkout page to send the planner to.
 * @throws {ServiceError} When Stripe is not configured, fails or answers with an unexpected URL.
 */
const createCheckoutSession = async ({ userId, email, customerId, priceId, couponId, successUrl, cancelUrl }) => {
    const session = await callStripe('/checkout/sessions', {
        method: 'POST',
        body: {
            mode: 'subscription',
            line_items: [{ price: priceId, quantity: 1 }],
            client_reference_id: userId,
            // A returning planner reuses their customer (and its saved card); a new one is created from the email.
            ...(customerId ? { customer: customerId } : { customer_email: email }),
            subscription_data: { metadata: { user_id: userId } },
            ...(couponId ? { discounts: [{ coupon: couponId }] } : { allow_promotion_codes: 'true' }),
            success_url: successUrl,
            cancel_url: cancelUrl
        }
    });
    const url = stripePageUrl(session.url);
    if (!url) throw new ServiceError('unavailable', 'Stripe Checkout answered without a Stripe URL');
    return url;
};

/**
 * Reads a finished Checkout session with its subscription.
 * @param {string} sessionId
 * @returns {Promise<{client_reference_id: string|null, customer: string|null, subscription: Object|null}>}
 * @throws {ServiceError}
 */
const retrieveCheckoutSession = (sessionId) =>
    callStripe(`/checkout/sessions/${encodeURIComponent(sessionId)}`, { query: { 'expand[]': 'subscription' } });

/**
 * Opens Stripe's customer portal (change plan, update card, cancel, invoices).
 * @param {string} customerId
 * @param {string} returnUrl
 * @returns {Promise<string>} The portal page.
 * @throws {ServiceError}
 */
const createPortalSession = async (customerId, returnUrl) => {
    const session = await callStripe('/billing_portal/sessions', {
        method: 'POST',
        body: { customer: customerId, return_url: returnUrl }
    });
    const url = stripePageUrl(session.url);
    if (!url) throw new ServiceError('unavailable', 'Stripe portal answered without a Stripe URL');
    return url;
};

/**
 * Checks a webhook's Stripe-Signature header: an HMAC-SHA256 of "timestamp.body" with the
 * endpoint secret, made within the last five minutes. Any one matching v1 signature is enough
 * (Stripe sends several while a secret is being rotated).
 * @param {string|Buffer} rawBody - Exactly the bytes received.
 * @param {string|undefined} header
 * @param {string|undefined} secret
 * @param {number} [now] - Milliseconds, for tests.
 * @returns {boolean}
 */
const verifyStripeSignature = (rawBody, header, secret, now = Date.now()) => {
    if (!header || !secret) return false;
    const parts = header.split(',').map((part) => part.split('='));
    const timestamp = Number(parts.find(([key]) => key === 't')?.[1]);
    if (!Number.isInteger(timestamp)) return false;
    if (Math.abs(now / MS_PER_SECOND - timestamp) > SIGNATURE_TOLERANCE_SECONDS) return false;
    const expected = Buffer.from(createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex'));
    return parts
        .filter(([key]) => key === 'v1')
        .some(([, value]) => {
            const given = Buffer.from(String(value));
            return given.length === expected.length && timingSafeEqual(given, expected);
        });
};

/**
 * The fields the app keeps from a Stripe subscription object. The current period sits on the
 * subscription item in recent API versions and on the subscription in older ones.
 * @param {Object} subscription
 * @returns {{subscriptionId: string, customerId: string|null, userId: string|null, status: string, plan: string|null, interval: string|null, currentPeriodEnd: Date|null, cancelAtPeriodEnd: boolean}}
 */
const readSubscription = (subscription) => {
    const item = subscription?.items?.data?.[0];
    const price = planForPrice(item?.price?.id);
    const periodEnd = item?.current_period_end ?? subscription?.current_period_end;
    return {
        subscriptionId: String(subscription?.id ?? ''),
        customerId:
            typeof subscription?.customer === 'string' ? subscription.customer : (subscription?.customer?.id ?? null),
        userId: subscription?.metadata?.user_id ?? null,
        status: String(subscription?.status ?? ''),
        plan: price?.plan ?? null,
        interval: price?.interval ?? null,
        currentPeriodEnd: Number.isFinite(periodEnd) ? new Date(periodEnd * MS_PER_SECOND) : null,
        cancelAtPeriodEnd: subscription?.cancel_at_period_end === true
    };
};

export {
    isStripeConfigured,
    priceIdFor,
    couponFor,
    createCheckoutSession,
    retrieveCheckoutSession,
    createPortalSession,
    verifyStripeSignature,
    readSubscription
};
