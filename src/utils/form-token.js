import { createHmac, timingSafeEqual } from 'node:crypto';

// Signed, time-limited form tokens for forms shown inside another site's page (the embeddable
// inquiry form, CLD-026). There the browser keeps our session cookie away (SameSite=Lax and
// third-party cookie blocking), so the session's CSRF token can't be checked. Each token names
// its purpose (and the form it belongs to), so it is good for that form only.

const SIGNATURE = /^[0-9a-f]{64}$/;

const sign = (purpose, issuedAt) =>
    createHmac('sha256', process.env.SESSION_SECRET ?? '')
        .update(`form-token:${purpose}:${issuedAt}`)
        .digest('hex');

/**
 * A token for one form, to put in a hidden field.
 * @param {string} purpose - What the form is, e.g. `inquiry-embed:<key>`.
 * @param {number} [now] - Milliseconds since the epoch (for tests).
 * @returns {string} `<issuedAt>.<hex signature>`.
 */
const formToken = (purpose, now = Date.now()) => `${now}.${sign(purpose, now)}`;

/**
 * Whether a submitted token was made by formToken for this purpose and is not older than maxAgeMs
 * (nor from the future). Compared in constant time.
 * @param {string} purpose
 * @param {unknown} token - From the form.
 * @param {number} maxAgeMs
 * @param {number} [now]
 * @returns {boolean}
 */
const isFormToken = (purpose, token, maxAgeMs, now = Date.now()) => {
    if (typeof token !== 'string') return false;
    const [issued, signature, extra] = token.split('.');
    if (extra !== undefined || !/^\d{1,15}$/.test(issued ?? '') || !SIGNATURE.test(signature ?? '')) return false;
    const issuedAt = Number(issued);
    if (issuedAt > now || now - issuedAt > maxAgeMs) return false;
    return timingSafeEqual(Buffer.from(sign(purpose, issuedAt), 'hex'), Buffer.from(signature, 'hex'));
};

export { formToken, isFormToken };
