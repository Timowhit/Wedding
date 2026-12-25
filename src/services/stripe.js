import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { BILLING_INTERVALS, PLANS } from '../constants.js';
import { ServiceError, fetchJson } from './http.js';

/**
 * Stripe Billing over its REST API: Checkout for new subscriptions, the customer portal for
 * changes and cancelling, and signed webhooks for what happens later. Stripe is the source of
 * truth; the app keeps a copy of each planner's subscription (models/billing.js).
 */

const API_URL = 'https://api.stripe.com/v1';
// Every request names the API version it was written and tested against, so a change to the
// account's default version in the Stripe dashboard cannot change what these calls send or read.
// Webhook payloads follow the webhook endpoint's own version, set in the dashboard (see
// docs/architecture/billing-and-entitlements.md). Change this only with the fields read below.
const STRIPE_API_VERSION = '2026-11-18.endive';
// Repeated Checkout requests with the same choices inside this window get Stripe's first answer
// back (one session), so a double submit or two tabs cannot start two checkouts.
const CHECKOUT_IDEMPOTENCY_WINDOW_MS = 10 * 60 * 1000;
// Stripe answers 409 while a request with the same idempotency key is still running.
const HTTP_CONFLICT = 409;
const IDEMPOTENCY_RETRY_MS = 1000;
// Stripe's hosted pages (Checkout and the customer portal), built so they don't read as i18n keys.
const STRIPE_PAGE_HOSTS = ['checkout', 'billing', 'connect'].map((name) => `${name}.stripe.com`);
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

/**
 * Online invoice payments (CLD-033) need only the secret key: they run on each planner's own
 * connected account, with no prices of ours.
 * @returns {boolean}
 */
const isConnectConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);

const callStripe = (path, { method = 'GET', body, query, idempotencyKey, connect = false, account } = {}) => {
    if (!(connect ? isConnectConfigured() : isStripeConfigured())) {
        throw new ServiceError('not-configured', 'Stripe settings are missing');
    }
    const search = query ? `?${toForm(query)}` : '';
    return fetchJson(`${API_URL}${path}${search}`, {
        method,
        headers: {
            Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            'Stripe-Version': STRIPE_API_VERSION,
            ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
            // A request made on a planner's connected account (CLD-033 direct charges).
            ...(account ? { 'Stripe-Account': account } : {})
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
 * The idempotency key for one planner's Checkout choice: the same user, price, coupon, customer,
 * email and return pages inside one time window give the same key. Stripe rejects a reused key
 * whose request differs, so everything sent is part of it. Hashed, so no email reaches the key.
 * @param {Object} body - The Checkout request body.
 * @param {number} [now] - Milliseconds, for tests.
 * @returns {string}
 */
const checkoutIdempotencyKey = (body, now = Date.now()) => {
    const slot = Math.floor(now / CHECKOUT_IDEMPOTENCY_WINDOW_MS);
    const digest = createHash('sha256')
        .update(JSON.stringify([slot, toForm(body).toString()]))
        .digest('hex');
    return `checkout-${digest}`;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Starts a Stripe Checkout session for a subscription.
 * @param {{userId: string, email: string, customerId: string|null, priceId: string, couponId: string|null, trialDays?: number|null, successUrl: string, cancelUrl: string}} options
 * @param {{retryDelayMs?: number}} [timing] - How long to wait before retrying a 409, for tests.
 * @returns {Promise<string>} The Checkout page to send the planner to.
 * @throws {ServiceError} When Stripe is not configured, fails or answers with an unexpected URL.
 */
const createCheckoutSession = async (
    { userId, email, customerId, priceId, couponId, trialDays, successUrl, cancelUrl },
    { retryDelayMs = IDEMPOTENCY_RETRY_MS } = {}
) => {
    const body = {
        mode: 'subscription',
        line_items: [{ price: priceId, quantity: 1 }],
        client_reference_id: userId,
        // A returning planner reuses their customer (and its saved card); a new one is created from the email.
        ...(customerId ? { customer: customerId } : { customer_email: email }),
        subscription_data: { metadata: { user_id: userId }, trial_period_days: trialDays ?? undefined },
        ...(couponId ? { discounts: [{ coupon: couponId }] } : { allow_promotion_codes: 'true' }),
        success_url: successUrl,
        cancel_url: cancelUrl
    };
    const request = { method: 'POST', body, idempotencyKey: checkoutIdempotencyKey(body) };
    let session;
    try {
        session = await callStripe('/checkout/sessions', request);
    } catch (error) {
        // A second submit that overlaps the first: once the first finishes, the same key returns its session.
        if (error.status !== HTTP_CONFLICT) throw error;
        await wait(retryDelayMs);
        session = await callStripe('/checkout/sessions', request);
    }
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
 * Reads a subscription as Stripe holds it now (used when two webhook reports tie, CLD-021).
 * @param {string} subscriptionId
 * @returns {Promise<Object>} Stripe's subscription object.
 * @throws {ServiceError}
 */
const retrieveSubscription = (subscriptionId) => callStripe(`/subscriptions/${encodeURIComponent(subscriptionId)}`);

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
 * Creates the planner's connected account (CLD-033): an Express account where Stripe charges the
 * account its own fees and carries losses the account cannot cover, so Forever Planner pays no
 * Connect fees and holds no liability (owner decision C1, no platform fee). One account per
 * planner: the idempotency key is the planner's id.
 * @param {{userId: string, email: string}} planner
 * @returns {Promise<string>} The new account id.
 * @throws {ServiceError}
 */
const createConnectedAccount = async ({ userId, email }) => {
    const account = await callStripe('/accounts', {
        method: 'POST',
        connect: true,
        idempotencyKey: `connect-account-${userId}`,
        body: {
            email,
            controller: {
                fees: { payer: 'account' },
                losses: { payments: 'stripe' },
                stripe_dashboard: { type: 'express' }
            },
            metadata: { user_id: userId }
        }
    });
    if (!account?.id) throw new ServiceError('unavailable', 'Stripe answered without an account id');
    return account.id;
};

/**
 * A one-time link to Stripe's own onboarding pages (identity and bank details) for the account.
 * @param {string} accountId
 * @param {{refreshUrl: string, returnUrl: string}} urls - Where Stripe sends the planner back.
 * @returns {Promise<string>} The onboarding page.
 * @throws {ServiceError}
 */
const createAccountLink = async (accountId, { refreshUrl, returnUrl }) => {
    const link = await callStripe('/account_links', {
        method: 'POST',
        connect: true,
        body: { account: accountId, type: 'account_onboarding', refresh_url: refreshUrl, return_url: returnUrl }
    });
    const url = stripePageUrl(link?.url);
    if (!url) throw new ServiceError('unavailable', 'Stripe onboarding answered without a Stripe URL');
    return url;
};

/**
 * Reads a connected account back from Stripe: whether it can take card payments now.
 * @param {string} accountId
 * @returns {Promise<{id: string, chargesEnabled: boolean, userId: string|null}>}
 * @throws {ServiceError}
 */
const retrieveConnectedAccount = async (accountId) => {
    const account = await callStripe(`/accounts/${encodeURIComponent(accountId)}`, { connect: true });
    return {
        id: account.id,
        chargesEnabled: account.charges_enabled === true,
        userId: account.metadata?.user_id ?? null
    };
};

/**
 * Starts a Stripe Checkout payment for an invoice on the planner's own connected account (a direct
 * charge: the money, Stripe's fees and any dispute are the planner's). The amount is worked out by
 * the caller from summarizeInvoice, never taken from a form. Repeats inside the idempotency window
 * with the same amount get the same session back.
 * @param {{accountId: string, invoiceId: string, weddingId: string, label: string, amountCents: number, currency: string, successUrl: string, cancelUrl: string}} payment
 * @returns {Promise<string>} The Checkout page to send the couple to.
 * @throws {ServiceError}
 */
const createInvoiceCheckout = async ({
    accountId,
    invoiceId,
    weddingId,
    label,
    amountCents,
    currency,
    successUrl,
    cancelUrl
}) => {
    const metadata = { invoice_id: invoiceId, wedding_id: weddingId };
    const body = {
        mode: 'payment',
        client_reference_id: invoiceId,
        line_items: [
            {
                quantity: 1,
                price_data: {
                    currency: currency.toLowerCase(),
                    unit_amount: amountCents,
                    product_data: { name: label }
                }
            }
        ],
        metadata,
        payment_intent_data: { metadata },
        success_url: successUrl,
        cancel_url: cancelUrl
    };
    const session = await callStripe('/checkout/sessions', {
        method: 'POST',
        connect: true,
        account: accountId,
        body,
        idempotencyKey: `invoice-${checkoutIdempotencyKey({ accountId, ...body })}`
    });
    const url = stripePageUrl(session?.url);
    if (!url) throw new ServiceError('unavailable', 'Stripe Checkout answered without a Stripe URL');
    return url;
};

/**
 * Reads a Checkout Session back from the planner's connected account.
 * @param {string} accountId
 * @param {string} sessionId
 * @returns {Promise<Object>} Stripe's Checkout Session.
 * @throws {ServiceError}
 */
const retrieveInvoiceCheckout = (accountId, sessionId) =>
    callStripe(`/checkout/sessions/${encodeURIComponent(sessionId)}`, { connect: true, account: accountId });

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
    createInvoiceCheckout,
    retrieveInvoiceCheckout,
    isConnectConfigured,
    createConnectedAccount,
    createAccountLink,
    retrieveConnectedAccount,
    STRIPE_API_VERSION,
    checkoutIdempotencyKey,
    isStripeConfigured,
    priceIdFor,
    couponFor,
    createCheckoutSession,
    retrieveCheckoutSession,
    retrieveSubscription,
    createPortalSession,
    verifyStripeSignature,
    readSubscription
};
