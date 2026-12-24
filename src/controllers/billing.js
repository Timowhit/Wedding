import {
    AGENCY_SEATS,
    BILLING_INTERVALS,
    ENDED_SUBSCRIPTION_STATUSES,
    PLAN_PRICES_USD,
    PLANS,
    TRIAL_DAYS,
    WRITABLE_SUBSCRIPTION_STATUSES
} from '../constants.js';
import { isSameSecondReport, recordStripeEvent, saveSubscription, stripeEventSeen } from '../models/billing.js';
import { sendInBackground } from '../services/email.js';
import { ServiceError } from '../services/http.js';
import { notifyBilling } from '../services/notifications.js';
import {
    couponFor,
    createCheckoutSession,
    createPortalSession,
    isStripeConfigured,
    priceIdFor,
    readSubscription,
    retrieveCheckoutSession,
    retrieveSubscription,
    verifyStripeSignature
} from '../services/stripe.js';
import { appUrl } from '../utils/app-url.js';
import { foundingTrialDays, planComparison } from '../utils/billing.js';
import { setFlash } from '../utils/flash.js';
import { isUuid, readChoice, readText } from '../validators/common.js';

const CHECKOUT_SESSION_ID = /^cs_[A-Za-z0-9_]{1,200}$/;
const SUBSCRIPTION_EVENTS = new Set([
    'customer.subscription.created',
    'customer.subscription.updated',
    'customer.subscription.deleted'
]);
const MS_PER_SECOND = 1000;
const PG_UNIQUE_VIOLATION = '23505';

/** The subscription fields to save, with the user id kept only when it is a UUID (it came from Stripe). */
const subscriptionValues = (subscription) => {
    const values = readSubscription(subscription);
    return { ...values, userId: isUuid(values.userId) ? values.userId : null };
};

/**
 * The billing email a subscription change calls for (CLD-019), if any: a payment that just
 * started failing, or a paid subscription that just ended. Repeats of the same state send nothing.
 * @returns {{notice: 'paymentFailed'|'subscriptionEnded', dedupeKey: string}|null}
 */
const billingNoticeFor = (values, previousStatus) => {
    if (values.status === 'past_due' && previousStatus !== 'past_due') {
        const period = values.currentPeriodEnd ? values.currentPeriodEnd.toISOString() : 'none';
        return { notice: 'paymentFailed', dedupeKey: `paymentFailed:${values.subscriptionId}:${period}` };
    }
    if (
        ENDED_SUBSCRIPTION_STATUSES.includes(values.status) &&
        WRITABLE_SUBSCRIPTION_STATUSES.includes(previousStatus)
    ) {
        return { notice: 'subscriptionEnded', dedupeKey: `subscriptionEnded:${values.subscriptionId}` };
    }
    return null;
};

/**
 * What to save for a subscription event, and as of when. Normally the event itself, at the second
 * Stripe made it. When the saved state came from a report in that same second, the two cannot be
 * put in order, so the subscription is read back from Stripe and saved as of now (CLD-021). If
 * Stripe cannot be reached the event is applied as before; a later event corrects it.
 */
const subscriptionReport = async (eventId, values, reportedAt) => {
    if (!values.subscriptionId || !(await isSameSecondReport(values, reportedAt))) return { values, reportedAt };
    try {
        const current = subscriptionValues(await retrieveSubscription(values.subscriptionId));
        // The planner is found as the event found them; Stripe's copy only supplies the state.
        return {
            values: {
                ...current,
                userId: current.userId ?? values.userId,
                customerId: current.customerId ?? values.customerId
            },
            reportedAt: new Date()
        };
    } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        console.warn(
            `Stripe event ${eventId}: tied with the last report and Stripe could not be read (${error.reason})`
        );
        return { values, reportedAt };
    }
};

/** Turns a Stripe failure into a message on /billing; anything else is a real error. */
const billingFailed = (req, res, error) => {
    if (!(error instanceof ServiceError)) throw error;
    console.error('Stripe:', error.message);
    setFlash(req, 'error', 'billing.unavailable');
    res.redirect('/billing');
};

/**
 * Back from Stripe Checkout: reads the session from Stripe (never trusting the query string
 * beyond its id) and saves the subscription if the session is this planner's.
 */
const syncCheckoutSession = async (req, sessionId) => {
    const session = await retrieveCheckoutSession(sessionId);
    // An unfinished session has no subscription yet; only a completed one is saved.
    if (
        session.client_reference_id !== req.session.user.id ||
        session.status !== 'complete' ||
        !session.subscription?.id
    ) {
        return false;
    }
    const values = subscriptionValues(session.subscription);
    return saveSubscription({ ...values, userId: req.session.user.id }, new Date());
};

/** GET /billing: the planner's trial or plan, the plans on offer and their founding discount. */
const showBilling = async (req, res) => {
    const sessionId = readText(req.query.session_id);
    if (sessionId) {
        if (!CHECKOUT_SESSION_ID.test(sessionId) || !isStripeConfigured()) return res.redirect('/billing');
        try {
            if (await syncCheckoutSession(req, sessionId)) setFlash(req, 'success', 'billing.subscribed');
        } catch (error) {
            return billingFailed(req, res, error);
        }
        return res.redirect('/billing');
    }

    const user = req.session.user;
    res.render('billing', {
        title: req.t('billing.title'),
        configured: isStripeConfigured(),
        plans: PLANS.map((plan) => ({ plan, prices: PLAN_PRICES_USD[plan] })),
        comparison: planComparison(),
        trialDays: TRIAL_DAYS,
        agencySeats: AGENCY_SEATS,
        intervals: BILLING_INTERVALS,
        foundingPct: user.foundingPct ?? 0,
        foundingTrialDays: foundingTrialDays(user, 'professional'),
        subscribed: WRITABLE_SUBSCRIPTION_STATUSES.includes(user.subscriptionStatus),
        hasCustomer: Boolean(user.stripeCustomerId)
    });
};

/** POST /billing/checkout: sends the planner to Stripe Checkout for a plan and period. */
const processCheckout = async (req, res) => {
    const user = req.session.user;
    const plan = readChoice(readText(req.body?.plan), PLANS);
    const interval = readChoice(readText(req.body?.interval), BILLING_INTERVALS);
    const priceId = plan && interval ? priceIdFor(plan, interval) : null;
    if (!priceId) {
        setFlash(req, 'error', 'billing.choosePlan');
        return res.redirect('/billing');
    }
    // A subscription Stripe still holds (live, unpaid or incomplete) is changed or fixed in the
    // customer portal, so nobody pays twice.
    if (
        user.subscriptionId &&
        user.stripeCustomerId &&
        !ENDED_SUBSCRIPTION_STATUSES.includes(user.subscriptionStatus)
    ) {
        setFlash(req, 'info', 'billing.useManage');
        return res.redirect('/billing');
    }
    try {
        const url = await createCheckoutSession({
            userId: user.id,
            email: user.email,
            customerId: user.stripeCustomerId,
            priceId,
            couponId: couponFor(user.foundingPct ?? 0),
            trialDays: foundingTrialDays(user, plan),
            successUrl: `${appUrl(req)}/billing?session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: `${appUrl(req)}/billing`
        });
        res.redirect(303, url);
    } catch (error) {
        billingFailed(req, res, error);
    }
};

/** POST /billing/portal: Stripe's customer portal, to change plan, update the card or cancel. */
const processPortal = async (req, res) => {
    const customerId = req.session.user.stripeCustomerId;
    if (!customerId || !isStripeConfigured()) {
        setFlash(req, 'info', 'billing.noCustomer');
        return res.redirect('/billing');
    }
    try {
        res.redirect(303, await createPortalSession(customerId, `${appUrl(req)}/billing`));
    } catch (error) {
        billingFailed(req, res, error);
    }
};

/**
 * POST /billing/webhook (public, signed by Stripe): subscription changes made in Checkout, the
 * portal or by Stripe itself (renewals, failed payments, cancellation). Each event is applied
 * once, and never over a newer report.
 */
const processWebhook = async (req, res, next) => {
    if (!isStripeConfigured()) return next();
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!verifyStripeSignature(rawBody, req.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET)) {
        return res.status(400).type('text/plain').send('Invalid signature');
    }
    let event;
    try {
        event = JSON.parse(rawBody);
    } catch {
        return res.status(400).type('text/plain').send('Invalid JSON');
    }
    const id = readText(event?.id);
    const type = readText(event?.type);
    if (!id || (await stripeEventSeen(id))) return res.json({ received: true });

    if (SUBSCRIPTION_EVENTS.has(type) && Number.isInteger(event.created)) {
        const report = await subscriptionReport(
            id,
            subscriptionValues(event.data?.object),
            new Date(event.created * MS_PER_SECOND)
        );
        const { values } = report;
        // A price the app has no setting for still counts as a paid plan (Solo); see planAccess.
        if (!values.plan) console.warn(`Stripe event ${id}: price is not one of the configured plans`);
        try {
            const saved = await saveSubscription(values, report.reportedAt);
            const notice = saved ? billingNoticeFor(values, saved.previousStatus) : null;
            // Stripe only needs a quick answer; the email goes out after it.
            if (notice) {
                sendInBackground(() => notifyBilling(notice.notice, saved.userId, { dedupeKey: notice.dedupeKey }));
            }
        } catch (error) {
            // A customer already linked to another account: retrying would never succeed.
            if (error.code !== PG_UNIQUE_VIOLATION) throw error;
            console.warn(`Stripe event ${id}: customer belongs to another account`);
        }
    }
    await recordStripeEvent(id, type);
    res.json({ received: true });
};

export { showBilling, processCheckout, processPortal, processWebhook };
