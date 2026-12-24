import { TRIAL_NOTICE_DAYS } from '../constants.js';
import { translate } from '../i18n/index.js';
import {
    findBillingRecipient,
    findDecisionAsker,
    findInquiryRecipient,
    findInvoiceRecipients,
    findRsvpDigests,
    findRsvpRecipients,
    findTrialsEnding,
    markRsvpDigestSent
} from '../models/notifications.js';
import { formatCurrency, formatDate } from '../utils/format.js';
import { invoiceNumberLabel, summarizeInvoice } from '../utils/invoices.js';
import { dayIso, weddingToday } from '../utils/today.js';
import { isEmailConfigured, renderEmail, sendLoggedEmail } from './email.js';
import { isEmail } from '../validators/common.js';

/**
 * The emails the app sends when something happens: a new inquiry, a guest's RSVP, an answered
 * decision, an invoice sent to clients, and billing notices. Each is written in the recipient's
 * own language and sent through sendLoggedEmail, so every one is in `email_log`. Optional ones
 * (NOTIFY_KINDS) are only sent to people who kept them on in Settings; the recipient queries
 * in models/notifications.js apply that.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const appUrl = () => (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');

/** Translation and formatting in one recipient's language. */
const speaker = (lang) => ({
    lang,
    t: (key, vars) => translate(lang, key, vars)
});

/** The footer of an optional email: where to turn it off. */
const settingsFooter = (t) => ({ text: t('notify.footer'), url: `${appUrl()}/settings` });

/**
 * A link to a page of one wedding (CLD-050). It goes through /wedding/:id/go, which opens that
 * wedding first (asking when another is open), so a planner with several weddings never lands
 * on another wedding's page. `path` is always one of the app's own paths, never user input.
 */
const weddingLink = (weddingId, path) => `${appUrl()}/wedding/${weddingId}/go?to=${path}`;

/** The footer of a billing notice: why it arrives although it cannot be turned off. */
const billingFooter = (t) => ({ text: t('notify.billingFooter'), url: `${appUrl()}/billing` });

/** Builds and sends one email to one recipient. */
const sendTo = (recipient, { kind, subject, lines, button, footer = null, weddingId, refId, dedupeKey, replyTo }) => {
    const { text, html } = renderEmail({ lines, button, footer });
    return sendLoggedEmail({
        kind,
        to: recipient.email,
        subject,
        text,
        html,
        userId: recipient.id,
        weddingId,
        refId,
        dedupeKey,
        headers: replyTo ? { 'Reply-To': replyTo } : undefined
    });
};

/**
 * Tells a planner that an inquiry came in through their form (CLD-026). Only the name, date
 * and guest count are in the email; the rest is in the lead, behind sign-in.
 * @param {string} plannerId
 * @param {{id: string, name: string, weddingDate: string|null, guests: number|null}} lead
 * @returns {Promise<string>} sendLoggedEmail's status, or `skipped` when the planner turned these off.
 */
const notifyInquiry = async (plannerId, lead) => {
    const planner = await findInquiryRecipient(plannerId);
    if (!planner) return 'skipped';
    const { t, lang } = speaker(planner.language);
    const lines = [t('notify.inquiryIntro', { name: lead.name })];
    if (lead.weddingDate) lines.push(t('notify.inquiryDate', { date: formatDate(lead.weddingDate, lang) }));
    if (lead.guests) lines.push(t('notify.inquiryGuests', { count: lead.guests }));
    return sendTo(planner, {
        kind: 'inquiry',
        subject: t('notify.inquirySubject', { name: lead.name }),
        lines,
        button: { label: t('notify.inquiryButton'), url: `${appUrl()}/leads/${lead.id}` },
        footer: settingsFooter(t),
        refId: lead.id
    });
};

/**
 * Tells a wedding's owners that a guest answered (or changed their answer) through their RSVP link.
 * @param {{id: string, name: string, wedding_id: string, wedding_name: string}} guest
 * @param {{rsvp: 'Confirmed'|'Declined', plusOne: string|null}} answer
 * @returns {Promise<number>} How many emails were sent.
 */
const notifyRsvp = async (guest, answer) => {
    let sent = 0;
    for (const owner of await findRsvpRecipients(guest.wedding_id)) {
        const { t } = speaker(owner.language);
        const vars = { guest: guest.name, wedding: guest.wedding_name };
        const sentence = t(answer.rsvp === 'Confirmed' ? 'notify.rsvpYes' : 'notify.rsvpNo', vars);
        const lines = [sentence];
        if (answer.rsvp === 'Confirmed' && answer.plusOne) {
            lines.push(t('notify.rsvpPlusOne', { name: answer.plusOne }));
        }
        const status = await sendTo(owner, {
            kind: 'rsvp',
            subject: sentence,
            lines,
            button: { label: t('notify.rsvpButton'), url: weddingLink(guest.wedding_id, '/guests') },
            footer: settingsFooter(t),
            weddingId: guest.wedding_id,
            refId: guest.id
        });
        if (status === 'sent') sent += 1;
    }
    return sent;
};

/**
 * Tells whoever asked a decision that it was approved or sent back, with the comment.
 * @param {{id: string, name: string}} wedding
 * @param {{id: string, title: string}} decision
 * @param {{status: 'approved'|'changes_requested', comment: string|null, tasksAdded?: {count: number, template: string}|null}} answer
 *   tasksAdded: the checklist tasks the approval added (CLD-073).
 * @param {{id: string, name: string}} answerer - The person who answered (never told about their own answer).
 * @returns {Promise<string>} sendLoggedEmail's status, or `skipped`.
 */
const notifyDecisionAnswered = async (wedding, decision, answer, answerer) => {
    const asker = await findDecisionAsker(decision.id, wedding.id, answerer.id);
    if (!asker) return 'skipped';
    const { t } = speaker(asker.language);
    const vars = { name: answerer.name, title: decision.title, wedding: wedding.name };
    const sentence = t(answer.status === 'approved' ? 'notify.decisionApproved' : 'notify.decisionSentBack', vars);
    const lines = [sentence];
    if (answer.comment) lines.push(t('notify.decisionComment', { comment: answer.comment }));
    const tasks = answer.tasksAdded;
    if (tasks?.count > 0) {
        const key = tasks.count === 1 ? 'notify.decisionTasksAddedOne' : 'notify.decisionTasksAddedMany';
        lines.push(t(key, { count: tasks.count, template: tasks.template }));
    }
    return sendTo(asker, {
        kind: 'decision',
        subject: sentence,
        lines,
        button: { label: t('notify.decisionButton'), url: weddingLink(wedding.id, '/decisions') },
        footer: settingsFooter(t),
        weddingId: wedding.id,
        refId: decision.id
    });
};

/**
 * Emails an invoice to every client of its wedding (CLD-034): the number, total, what is still
 * owed and the next installment, with a link to the invoice in the app. Replies go to the
 * issuing planner.
 * @param {{id: string, name: string, time_zone?: string|null}} wedding - time_zone: what "overdue" is counted in.
 * @param {object} invoice - From findInvoice (with lines, installments and payments).
 * @returns {Promise<{recipients: number, sent: number}>} recipients 0 means the wedding has no client yet.
 */
const sendInvoice = async (wedding, invoice) => {
    const clients = await findInvoiceRecipients(wedding.id);
    const summary = summarizeInvoice(invoice, weddingToday(wedding));
    const number = invoiceNumberLabel(invoice.number);
    const issuer = invoice.issuer_name || invoice.issuer_email;
    let sent = 0;
    for (const client of clients) {
        const { t, lang } = speaker(client.language);
        const lines = [
            t('notify.invoiceIntro', { issuer, number, title: invoice.title }),
            t('notify.invoiceTotal', { amount: formatCurrency(summary.total, lang, invoice.currency) }),
            t('notify.invoiceBalance', { amount: formatCurrency(summary.balance, lang, invoice.currency) })
        ];
        if (summary.nextDue) {
            lines.push(
                t('notify.invoiceNextDue', {
                    amount: formatCurrency(summary.nextDue.owed, lang, invoice.currency),
                    date: formatDate(summary.nextDue.due_on, lang)
                })
            );
        }
        const status = await sendTo(client, {
            kind: 'invoice',
            subject: t('notify.invoiceSubject', { number, issuer }),
            lines,
            button: { label: t('notify.invoiceButton'), url: weddingLink(wedding.id, `/invoices/${invoice.id}`) },
            weddingId: wedding.id,
            refId: invoice.id,
            replyTo: invoice.issuer_email
        });
        if (status === 'sent') sent += 1;
    }
    return { recipients: clients.length, sent };
};

/** The three billing notices: subject, body and button keys. */
const BILLING_NOTICES = Object.freeze({
    trialEnding: { subject: 'notify.trialEndingSubject', body: 'notify.trialEndingBody', button: 'notify.choosePlan' },
    paymentFailed: {
        subject: 'notify.paymentFailedSubject',
        body: 'notify.paymentFailedBody',
        button: 'notify.updatePayment'
    },
    subscriptionEnded: {
        subject: 'notify.subscriptionEndedSubject',
        body: 'notify.subscriptionEndedBody',
        button: 'notify.choosePlan'
    }
});

/**
 * Sends a planner a billing notice (CLD-019). Not optional: it is about their own account.
 * @param {'trialEnding'|'paymentFailed'|'subscriptionEnded'} notice
 * @param {string} userId
 * @param {{dedupeKey: string, date?: string|null}} options - `dedupeKey` sends each notice once
 *        per event (a trial, a Stripe event); `date` (YYYY-MM-DD) is the trial's last day.
 * @returns {Promise<string>} sendLoggedEmail's status, or `skipped` for a non-planner or trial account.
 */
const notifyBilling = async (notice, userId, { dedupeKey, date = null }) => {
    const planner = await findBillingRecipient(userId);
    if (!planner) return 'skipped';
    const { t, lang } = speaker(planner.language);
    const keys = BILLING_NOTICES[notice];
    const vars = { date: date ? formatDate(date, lang) : '' };
    return sendTo(planner, {
        kind: `billing-${notice}`,
        subject: t(keys.subject, vars),
        lines: [t(keys.body, vars)],
        button: { label: t(keys.button), url: `${appUrl()}/billing` },
        footer: billingFooter(t),
        dedupeKey
    });
};

/**
 * Tells a person, at their old address, that their account's email was changed (CLD-030), so a
 * change they did not make does not go unnoticed. Not optional: it is about their own account.
 * @param {{id: string, language: string}} user - The account after the change.
 * @param {string} oldEmail
 * @param {string} newEmail
 * @returns {Promise<string>} sendLoggedEmail's status (`off` when email is not set up).
 */
const notifyEmailChanged = (user, oldEmail, newEmail) => {
    const { t } = speaker(user.language);
    return sendTo(
        { id: user.id, email: oldEmail },
        {
            kind: 'email-changed',
            subject: t('notify.emailChangedSubject'),
            lines: [t('notify.emailChangedBody', { email: newEmail }), t('notify.emailChangedNotYou')],
            button: { label: t('notify.openSettings'), url: `${appUrl()}/settings` }
        }
    );
};

/**
 * The daily trial check: tells each planner whose trial ends within TRIAL_NOTICE_DAYS, once per
 * trial end date (running twice in a day, or every day of the window, sends one email).
 * @param {{now?: Date, log?: Pick<Console, 'info'|'error'>}} [options]
 * @returns {Promise<{sent: number, failed: number, configured: boolean}>}
 */
const runTrialNotices = async ({ now = new Date(), log = console } = {}) => {
    if (!isEmailConfigured()) return { sent: 0, failed: 0, configured: false };
    const result = { sent: 0, failed: 0, configured: true };
    const until = new Date(now.getTime() + TRIAL_NOTICE_DAYS * MS_PER_DAY);
    for (const planner of await findTrialsEnding(now, until)) {
        const lastDay = dayIso(planner.trial_ends_at);
        try {
            const status = await notifyBilling('trialEnding', planner.id, {
                dedupeKey: `trialEnding:${planner.id}:${lastDay}`,
                date: lastDay
            });
            if (status === 'sent') result.sent += 1;
            if (status === 'failed') result.failed += 1;
        } catch (error) {
            result.failed += 1;
            log.error(`Trial notice for user ${planner.id} failed: ${error.message}`);
        }
    }
    return result;
};

/**
 * The daily RSVP summaries (CLD-050), run with the reminders job: one email per person who chose
 * a summary, listing the answers given since their last one. A person is marked only once their
 * email went out, so a failed one is tried again the next day with nothing lost.
 * @param {{now?: Date, log?: Pick<Console, 'info'|'error'>}} [options]
 * @returns {Promise<{sent: number, failed: number, configured: boolean}>}
 */
const runRsvpDigests = async ({ now = new Date(), log = console } = {}) => {
    if (!isEmailConfigured()) return { sent: 0, failed: 0, configured: false };
    const result = { sent: 0, failed: 0, configured: true };
    for (const person of await findRsvpDigests(now)) {
        try {
            const { t } = speaker(person.language);
            const lines = [t('notify.rsvpDigestIntro')];
            for (const answer of person.answers) {
                const vars = { guest: answer.guest_name, wedding: answer.wedding_name };
                lines.push(t(answer.rsvp === 'Confirmed' ? 'notify.rsvpYes' : 'notify.rsvpNo', vars));
                if (answer.rsvp === 'Confirmed' && answer.plus_one) {
                    lines.push(t('notify.rsvpPlusOne', { name: answer.plus_one }));
                }
            }
            const weddings = new Set(person.answers.map((answer) => answer.wedding_id));
            const [onlyWedding] = weddings;
            const count = person.answers.length;
            const status = await sendTo(person, {
                kind: 'rsvp',
                subject: t(count === 1 ? 'notify.rsvpDigestSubjectOne' : 'notify.rsvpDigestSubject', { count }),
                lines,
                button:
                    weddings.size === 1
                        ? { label: t('notify.rsvpButton'), url: weddingLink(onlyWedding, '/guests') }
                        : { label: t('notify.rsvpDigestButton'), url: `${appUrl()}/` },
                footer: settingsFooter(t),
                weddingId: weddings.size === 1 ? onlyWedding : undefined,
                dedupeKey: `rsvpDigest:${person.id}:${now.toISOString()}`
            });
            if (status === 'failed') {
                result.failed += 1;
                continue;
            }
            await markRsvpDigestSent(person.id, now);
            if (status === 'sent') result.sent += 1;
        } catch (error) {
            result.failed += 1;
            log.error(`RSVP summary for user ${person.id} failed: ${error.message}`);
        }
    }
    return result;
};

/**
 * Where founding planners' feedback goes (CLD-105): FEEDBACK_EMAIL, set by the owner. Null when it
 * is unset or not an address, so the feedback page says it is not open yet instead of failing.
 * @returns {string|null}
 */
const feedbackAddress = () => {
    const address = (process.env.FEEDBACK_EMAIL ?? '').trim();
    return isEmail(address) ? address : null;
};

/**
 * Sends a founding planner's feedback to the owner (CLD-105), in English, with replies going to the
 * planner. Only what they typed, their name, address and founding number are in it.
 * @param {{id: string, name: string, email: string, foundingNumber: number}} planner
 * @param {string} message - Already validated.
 * @returns {Promise<'sent'|'failed'|'duplicate'|'off'>} `off` when email or FEEDBACK_EMAIL is not set up.
 */
const sendFeedback = async (planner, message) => {
    const to = feedbackAddress();
    if (!to || !isEmailConfigured()) return 'off';
    const { t } = speaker('en');
    return sendTo(
        { id: null, email: to },
        {
            kind: 'feedback',
            subject: t('feedback.emailSubject', { number: planner.foundingNumber, name: planner.name }),
            lines: [
                t('feedback.emailIntro', { number: planner.foundingNumber, name: planner.name, email: planner.email }),
                message
            ],
            replyTo: planner.email,
            refId: planner.id
        }
    );
};

export {
    feedbackAddress,
    sendFeedback,
    runRsvpDigests,
    notifyInquiry,
    notifyRsvp,
    notifyDecisionAnswered,
    sendInvoice,
    notifyBilling,
    notifyEmailChanged,
    runTrialNotices
};
