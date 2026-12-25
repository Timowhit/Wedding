import { recordStripeEvent, stripeEventSeen } from '../models/billing.js';
import {
    findInvoice,
    findInvoiceForPayment,
    findInvoiceForStripePayment,
    recordOnlinePayment,
    recordStripeRefund,
    removeStripeRefund
} from '../models/invoices.js';
import { findConnectedAccount } from '../models/stripe-connect.js';
import { ServiceError } from '../services/http.js';
import {
    createInvoiceCheckout,
    isConnectConfigured,
    retrieveInvoiceCheckout,
    verifyStripeSignature
} from '../services/stripe.js';
import { appUrl } from '../utils/app-url.js';
import { setFlash } from '../utils/flash.js';
import { amountDueNow, amountToCents, invoiceNumberLabel, summarizeInvoice } from '../utils/invoices.js';
import { weddingToday } from '../utils/today.js';
import { isUuid, readText } from '../validators/common.js';

/**
 * Online invoice payments, step two (CLD-033): a couple pays what is due on an invoice by card,
 * into the issuing planner's own connected Stripe account. The amount comes only from
 * summarizeInvoice. A payment is recorded once per Checkout Session, by whichever comes first:
 * the couple's return from Checkout (read back from Stripe by id) or the verified Connect webhook.
 * A refund the planner makes in their Stripe dashboard comes back through the same webhook and is
 * recorded once per Stripe refund, matched to the payment by its PaymentIntent.
 */

const CENTS = 100;
// Checkout Session ids look like cs_test_a1B2… or cs_live_…; anything else is not sent to Stripe.
const SESSION_ID_PATTERN = /^cs_[A-Za-z0-9_]{1,250}$/;
const PAYMENT_INTENT_PATTERN = /^pi_[A-Za-z0-9_]{1,250}$/;
const REFUND_ID_PATTERN = /^(re|pyr)_[A-Za-z0-9_]{1,250}$/;
const PAID_EVENTS = new Set(['checkout.session.completed', 'checkout.session.async_payment_succeeded']);
// Stripe sends these for refunds of every kind, dashboard ones included, since API 2024-10-28.
const REFUND_EVENTS = new Set(['refund.created', 'refund.updated']);
const REFUND_FAILED = 'refund.failed';

/**
 * The connected account that takes payments for an invoice: its issuing planner's, only when
 * Stripe said it can take card payments.
 * @param {{issuer_id: string|null}} invoice
 * @returns {Promise<string|null>} The account id, or null when the couple pays as agreed instead.
 */
const payeeAccount = async (invoice) => {
    if (!invoice.issuer_id || !isConnectConfigured()) return null;
    const { accountId, chargesEnabled } = await findConnectedAccount(invoice.issuer_id);
    return chargesEnabled ? accountId : null;
};

/**
 * Records a Checkout Session as a payment when it is one for this invoice, paid, in its currency.
 * @returns {Promise<{receiptNo: number, created: boolean}|null>} Null when the session does not match.
 */
const recordSession = async (invoice, wedding, session) => {
    if (session?.metadata?.invoice_id !== invoice.id || session.payment_status !== 'paid') return null;
    if (String(session.currency ?? '').toUpperCase() !== invoice.currency) return null;
    if (!Number.isInteger(session.amount_total) || session.amount_total <= 0) return null;
    const sessionId = readText(session.id);
    if (!SESSION_ID_PATTERN.test(sessionId)) return null;
    const paymentIntent = readText(session.payment_intent);
    return recordOnlinePayment(invoice.id, invoice.wedding_id, {
        sessionId,
        paymentIntent: PAYMENT_INTENT_PATTERN.test(paymentIntent) ? paymentIntent : null,
        amount: session.amount_total / CENTS,
        receivedOn: weddingToday(wedding)
    });
};

/**
 * The invoice a Stripe refund returns money from, when the refund is of an online payment and came
 * from the account of the planner who issued that invoice.
 * @returns {Promise<{id: string, wedding_id: string, currency: string, time_zone: string|null}|null>}
 */
const refundedInvoice = async (eventId, accountId, refund) => {
    const paymentIntent = readText(refund?.payment_intent);
    if (!PAYMENT_INTENT_PATTERN.test(paymentIntent)) return null;
    const invoice = await findInvoiceForStripePayment(paymentIntent);
    const issuerAccount = invoice?.issuer_id ? (await findConnectedAccount(invoice.issuer_id)).accountId : null;
    if (invoice && issuerAccount && accountId === issuerAccount) return invoice;
    console.warn(`Stripe event ${eventId}: not a refund of an invoice payment of this account`);
    return null;
};

/**
 * Applies a Stripe refund event: a succeeded refund in the invoice's currency is recorded once;
 * a refund that failed afterwards is taken off again.
 * @returns {Promise<void>}
 */
const applyRefundEvent = async (eventId, type, accountId, refund) => {
    const refundId = readText(refund?.id);
    if (!REFUND_ID_PATTERN.test(refundId)) return;
    const invoice = await refundedInvoice(eventId, accountId, refund);
    if (!invoice) return;
    if (type === REFUND_FAILED) {
        await removeStripeRefund(refundId, invoice.id);
        return;
    }
    if (refund.status !== 'succeeded') return;
    if (String(refund.currency ?? '').toUpperCase() !== invoice.currency) return;
    if (!Number.isInteger(refund.amount) || refund.amount <= 0) return;
    await recordStripeRefund(invoice.id, invoice.wedding_id, {
        refundId,
        amount: refund.amount / CENTS,
        receivedOn: weddingToday(invoice)
    });
};

const loadInvoice = (req) => (isUuid(req.params.id) ? findInvoice(req.params.id, req.wedding.id) : null);

/** POST /invoices/:id/pay: the couple pays what is due now, on Stripe's Checkout page. */
const processPayOnline = async (req, res, next) => {
    const invoice = await loadInvoice(req);
    if (!invoice) return next();
    const back = `/invoices/${invoice.id}`;
    const amount = amountDueNow(summarizeInvoice(invoice, weddingToday(req.wedding)), Boolean(invoice.voided_at));
    if (amount <= 0) {
        setFlash(req, 'info', 'invoices.nothingToPay');
        return res.redirect(back);
    }
    const accountId = await payeeAccount(invoice);
    if (!accountId) {
        setFlash(req, 'info', 'invoices.payAsAgreed');
        return res.redirect(back);
    }
    const label = invoiceNumberLabel(invoice.number);
    try {
        const url = await createInvoiceCheckout({
            accountId,
            invoiceId: invoice.id,
            weddingId: invoice.wedding_id,
            label: `${label} · ${invoice.title}`,
            amountCents: amountToCents(amount),
            currency: invoice.currency,
            successUrl: `${appUrl(req)}${back}/paid?session_id={CHECKOUT_SESSION_ID}`,
            cancelUrl: `${appUrl(req)}${back}`
        });
        return res.redirect(303, url);
    } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        console.warn(`Stripe Checkout for an invoice failed (${error.reason})`);
        setFlash(req, 'error', 'invoices.payUnavailable');
        return res.redirect(back);
    }
};

/**
 * GET /invoices/:id/paid?session_id=…: back from Checkout. The session is read from the planner's
 * account by id and recorded if it is paid; the query string is trusted for nothing else.
 */
const showPaid = async (req, res, next) => {
    const invoice = await loadInvoice(req);
    if (!invoice) return next();
    const back = `/invoices/${invoice.id}`;
    const sessionId = readText(req.query.session_id);
    const accountId = await payeeAccount(invoice);
    if (!SESSION_ID_PATTERN.test(sessionId) || !accountId) return res.redirect(back);
    try {
        const session = await retrieveInvoiceCheckout(accountId, sessionId);
        const saved = await recordSession(invoice, req.wedding, session);
        if (saved) {
            setFlash(req, 'success', 'invoices.paidOnline', {
                number: invoiceNumberLabel(invoice.number, saved.receiptNo)
            });
        } else setFlash(req, 'info', 'invoices.paymentPending');
    } catch (error) {
        if (!(error instanceof ServiceError)) throw error;
        console.warn(`Stripe Checkout could not be read back (${error.reason})`);
        setFlash(req, 'info', 'invoices.paymentPending');
    }
    return res.redirect(back);
};

/**
 * POST /billing/connect-webhook: events from planners' connected accounts, signed with the Connect
 * endpoint's own secret. A paid Checkout Session is recorded only when it came from the account of
 * the planner who issued the invoice it names.
 */
const processConnectWebhook = async (req, res, next) => {
    const secret = process.env.STRIPE_CONNECT_WEBHOOK_SECRET;
    if (!secret || !isConnectConfigured()) return next();
    const rawBody = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    if (!verifyStripeSignature(rawBody, req.get('stripe-signature'), secret)) {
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

    if (PAID_EVENTS.has(type)) {
        const session = event.data?.object;
        const invoiceId = readText(session?.metadata?.invoice_id);
        const invoice = isUuid(invoiceId) ? await findInvoiceForPayment(invoiceId) : null;
        const accountId = invoice?.issuer_id ? (await findConnectedAccount(invoice.issuer_id)).accountId : null;
        if (!invoice || !accountId || readText(event.account) !== accountId) {
            console.warn(`Stripe event ${id}: not a payment for an invoice of this account`);
        } else {
            await recordSession(invoice, invoice, session);
        }
    } else if (REFUND_EVENTS.has(type) || type === REFUND_FAILED) {
        await applyRefundEvent(id, type, readText(event.account), event.data?.object);
    }
    await recordStripeEvent(id, type);
    res.json({ received: true });
};

export { payeeAccount, processPayOnline, showPaid, processConnectWebhook };
