import nodemailer from 'nodemailer';
import { finishEmailLog, startEmailLog } from '../models/email-log.js';

/**
 * The one way the app sends email: transactional messages over SMTP (any provider: Resend,
 * Postmark, Brevo, Mailgun, a Gmail app password...), each recorded in `email_log`.
 * Without SMTP_HOST nothing is sent, nothing is logged, and callers carry on (an invite shows
 * its link instead). Tests swap the transport with setEmailTransport and never reach SMTP.
 */

/** Give up on a slow mail server instead of holding a request or the daily job. */
const SMTP_TIMEOUT_MS = 15_000;

/** @type {null | ((message: object) => Promise<unknown>)} */
let testTransport = null;
let transporter = null;

/**
 * @returns {boolean} True when emails can be sent (SMTP_HOST is set, or a test transport is in place).
 */
const isEmailConfigured = () => Boolean(testTransport || process.env.SMTP_HOST);

const getTransporter = () => {
    transporter ??= nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
        connectionTimeout: SMTP_TIMEOUT_MS,
        greetingTimeout: SMTP_TIMEOUT_MS,
        socketTimeout: SMTP_TIMEOUT_MS
    });
    return transporter;
};

/**
 * Replaces SMTP with a function that receives each message (tests only); null restores SMTP.
 * @param {null | ((message: {from: string, to: string, subject: string, text: string, html: string, headers?: object}) => Promise<unknown>)} send
 * @returns {void}
 */
const setEmailTransport = (send) => {
    testTransport = send;
};

/**
 * Escapes text for an HTML email body. Names come from users, so they must never be inserted raw.
 * @param {unknown} value
 * @returns {string}
 */
const escapeHtml = (value) =>
    String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');

/**
 * The house style for a plain email: paragraphs, an optional button with its link written out
 * below it, and an optional small footer (e.g. where to change which emails arrive).
 * @param {{lines: string[], button?: {label: string, url: string}|null, footer?: {text: string, url: string}|null}} content
 *        Already translated text; nothing in it is trusted as HTML.
 * @returns {{text: string, html: string}}
 */
const renderEmail = ({ lines, button = null, footer = null }) => {
    const paragraphs = lines.map((line) => `<p style="margin:0 0 16px;line-height:1.6">${escapeHtml(line)}</p>`);
    const buttonHtml = button
        ? `<p style="margin:24px 0"><a href="${escapeHtml(button.url)}" style="display:inline-block;padding:12px 28px;background:#a85a73;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(button.label)}</a></p>
<p style="font-size:13px;color:#6f6464;word-break:break-all">${escapeHtml(button.url)}</p>`
        : '';
    const footerHtml = footer
        ? `<p style="margin:24px 0 0;font-size:12px;color:#6f6464">${escapeHtml(footer.text)} <a href="${escapeHtml(footer.url)}" style="color:#6f6464">${escapeHtml(footer.url)}</a></p>`
        : '';
    const html = `<!doctype html>
<html><body style="margin:0;padding:24px;background:#faf8f5;font-family:Arial,sans-serif;color:#3d3535">
<div style="max-width:520px;margin:0 auto;background:#fff;border:1px solid #e8e2dc;border-radius:12px;padding:32px">
<h1 style="margin:0 0 24px;font-weight:400;color:#a85a73">Forever Planner</h1>
${paragraphs.join('\n')}
${buttonHtml}
${footerHtml}
</div></body></html>`;
    const text = [lines.join('\n\n'), button ? button.url : null, footer ? `${footer.text} ${footer.url}` : null]
        .filter(Boolean)
        .join('\n\n');
    return { text, html };
};

/** Hands one message to the transport. Throws what the transport throws. */
const deliver = async ({ to, subject, text, html, headers }) => {
    const message = {
        from: `Forever Planner <${process.env.FROM_EMAIL || 'noreply@localhost'}>`,
        to,
        subject,
        text,
        html,
        ...(headers ? { headers } : {})
    };
    if (testTransport) return testTransport(message);
    return getTransporter().sendMail(message);
};

/** A short, address-free description of a failure for the log. */
const errorCode = (error) => String(error?.code ?? error?.responseCode ?? 'send_failed').slice(0, 40);

/**
 * Sends one email and records it in `email_log`. Never throws for a delivery failure: the log
 * row says `failed` and the error goes to the server log (without the address or content), so
 * whatever caused the email (a guest's RSVP, a webhook) still completes.
 * @param {{kind: string, to: string, subject: string, text: string, html: string, headers?: object,
 *          userId?: string|null, weddingId?: string|null, refId?: string|null, dedupeKey?: string|null}} message
 *        `kind` names the email (e.g. `rsvp`); `userId` is the recipient's account, `refId`
 *        the record it is about; a `dedupeKey` that was sent before sends nothing.
 * @returns {Promise<'sent'|'failed'|'duplicate'|'off'>} `off` when email is not configured.
 * @throws {Error} Only when the log itself cannot be written (the database is down).
 */
const sendLoggedEmail = async ({ kind, to, subject, text, html, headers, userId, weddingId, refId, dedupeKey }) => {
    if (!isEmailConfigured()) return 'off';
    const logId = await startEmailLog({ kind, to, userId, weddingId, refId, dedupeKey });
    if (!logId) return 'duplicate';
    try {
        await deliver({ to, subject, text, html, headers });
    } catch (error) {
        console.error(`Email ${kind} (log ${logId}) failed: ${errorCode(error)}`);
        await finishEmailLog(logId, { sent: false, error: errorCode(error) });
        return 'failed';
    }
    await finishEmailLog(logId, { sent: true });
    return 'sent';
};

const pending = new Set();

/**
 * Runs an email job without holding up the response (a guest's RSVP should not wait for SMTP).
 * Errors are logged, never thrown.
 * @param {() => Promise<unknown>} job
 * @returns {void}
 */
const sendInBackground = (job) => {
    const run = Promise.resolve()
        .then(job)
        .catch((error) => console.error('Email job failed:', error.message))
        .finally(() => pending.delete(run));
    pending.add(run);
};

/**
 * Waits for every background email job started so far (tests, and a clean shutdown).
 * @returns {Promise<void>}
 */
const settleEmails = async () => {
    while (pending.size > 0) await Promise.all([...pending]);
};

/**
 * Sends a wedding invite.
 * @param {{to: string, inviteUrl: string, subject: string, lines: string[], buttonLabel: string, weddingId?: string}} message
 *        Already translated text; `lines` become paragraphs.
 * @returns {Promise<boolean>} True when the email was handed to the mail server; false when email
 *          is not configured or sending failed (then the owner copies the link instead).
 */
const sendInviteEmail = async ({ to, inviteUrl, subject, lines, buttonLabel, weddingId = null }) => {
    const { text, html } = renderEmail({ lines, button: { label: buttonLabel, url: inviteUrl } });
    return (await sendLoggedEmail({ kind: 'invite', to, subject, text, html, weddingId })) === 'sent';
};

/**
 * Sends a reminder summary built by services/reminders.js, with one-click unsubscribe headers.
 * @param {{to: string, subject: string, text: string, html: string, unsubscribeUrl: string, userId?: string}} message
 * @returns {Promise<boolean>} False when email is not configured.
 * @throws {Error} When sending failed, so the person is not marked as reminded and tomorrow tries again.
 */
const sendReminderEmail = async ({ to, subject, text, html, unsubscribeUrl, userId = null }) => {
    const status = await sendLoggedEmail({
        kind: 'reminder',
        to,
        subject,
        text,
        html,
        userId,
        headers: {
            'List-Unsubscribe': `<${unsubscribeUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
        }
    });
    if (status === 'failed') throw new Error('Reminder email could not be sent');
    return status === 'sent';
};

export {
    isEmailConfigured,
    setEmailTransport,
    escapeHtml,
    renderEmail,
    sendLoggedEmail,
    sendInBackground,
    settleEmails,
    sendInviteEmail,
    sendReminderEmail
};
