import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { isCalendarToken } from '../validators/calendar.js';

// Counters live in this process's memory, which is fine for a single server instance: they
// reset on restart and are not shared between instances. Behind a proxy (production), the
// client address comes from `trust proxy`, which server.js sets.

const MINUTE = 60 * 1000;

/** Renders the 429 page with a translated message. */
const tooManyRequests = (messageKey) => (req, res) => {
    res.status(429).render('errors/429', { title: req.t('errors.tooManyTitle'), message: req.t(messageKey) });
};

/**
 * @param {{ windowMs: number, limit: number, messageKey: string, skipSuccessfulRequests?: boolean, skipFailedRequests?: boolean, keyGenerator?: Function }} options
 * @returns {import('express').RequestHandler}
 */
const createLimiter = ({ messageKey, ...options }) =>
    rateLimit({
        standardHeaders: true, // sends the standard RateLimit-* headers
        legacyHeaders: false, // skips the old X-RateLimit-* headers
        handler: tooManyRequests(messageKey),
        ...options
    });

/** Password guessing: 10 failed logins per address per 15 minutes (a redirect = success). */
const loginLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 10,
    skipSuccessfulRequests: true,
    messageKey: 'errors.tooManyLogins'
});

/** Account creation runs the deliberately slow hasher: 10 attempts per address per hour. */
const registerLimiter = createLimiter({ windowMs: 60 * MINUTE, limit: 10, messageKey: 'errors.tooManyRegistrations' });
/** Trials per address per hour: each one is a small wedding in the database. */
const trialLimiter = createLimiter({ windowMs: 60 * MINUTE, limit: 10, messageKey: 'errors.tooManyTrials' });

/** Changing a password checks the current one, so it is limited like a login. */
const passwordLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 10,
    skipSuccessfulRequests: true,
    messageKey: 'errors.tooManyPasswordChanges'
});

/** Invites can send email: 20 per address per hour. */
const inviteLimiter = createLimiter({ windowMs: 60 * MINUTE, limit: 20, messageKey: 'errors.tooManyInvites' });
/** Emailing an invoice to a wedding's clients: 20 sends per address per hour. */
const invoiceEmailLimiter = createLimiter({
    windowMs: 60 * MINUTE,
    limit: 20,
    messageKey: 'errors.tooManyInvoiceEmails'
});
/** Founding planners' feedback (CLD-105): enough for real notes, too few to flood the owner's inbox. */
const feedbackLimiter = createLimiter({ windowMs: 60 * MINUTE, limit: 10, messageKey: 'errors.tooManyFeedback' });
/** Guests answering through their RSVP links: plenty for a household, too few to hammer tokens. */
const rsvpLimiter = createLimiter({ windowMs: 15 * MINUTE, limit: 30, messageKey: 'errors.tooManyRsvps' });
/** Opening RSVP links: looser, but stops link scanners piling up sessions. */
const rsvpViewLimiter = createLimiter({ windowMs: 15 * MINUTE, limit: 60, messageKey: 'errors.tooManyRsvps' });

/**
 * Inquiries sent through planners' public forms (each is a new lead): counted per address and
 * form, and only those that went through, so couples on a wedding fair's shared Wi-Fi, or one
 * correcting a typo, are not turned away. The planner's daily limit (INQUIRY_DAILY_LIMIT) still
 * caps a flood.
 */
const inquiryLimiter = createLimiter({
    windowMs: 60 * MINUTE,
    limit: 30,
    skipFailedRequests: true,
    keyGenerator: (req) => `${ipKeyGenerator(req.ip)}:inquire:${req.params.key}`,
    messageKey: 'errors.tooManyInquiries'
});
/** Opening inquiry forms: looser, but stops link scanners piling up sessions. */
const inquiryViewLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 60,
    messageKey: 'errors.tooManyInquiryViews'
});

/**
 * Calendar feeds: counted per link, not per address, because calendar apps fetch every feed
 * from a few shared servers. Apps poll about hourly, so 30 in 15 minutes is far above normal.
 * A string that can't be a feed token is counted per address instead, so guessing made-up
 * tokens can't add a counter for each one.
 */
const calendarFeedLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 30,
    keyGenerator: (req) =>
        isCalendarToken(req.params.token) ? `feed:${req.params.token}` : `feed-junk:${ipKeyGenerator(req.ip)}`,
    messageKey: 'errors.tooManyFeedRequests'
});

/** Music and photo searches call third-party APIs with quotas: 60 per address per 15 minutes. */
const searchLimiter = createLimiter({
    windowMs: 15 * MINUTE,
    limit: 60,
    skip: (req) => !req.query.q, // plain page views are not searches
    messageKey: 'errors.tooManySearches'
});

/** Uploads: 60 per person per hour (each can be 10 MB). Keyed by account, so a shared office address doesn't share the limit. */
const uploadLimiter = createLimiter({
    windowMs: 60 * MINUTE,
    limit: 60,
    keyGenerator: (req) => `user:${req.session.user.id}`,
    messageKey: 'files.tooMany'
});

/** Data exports: 10 per person per hour. Each reads a whole wedding (files included), so keyed by account. */
const exportLimiter = createLimiter({
    windowMs: 60 * MINUTE,
    limit: 10,
    keyGenerator: (req) => `user:${req.session.user.id}`,
    messageKey: 'errors.tooManyExports'
});

export {
    exportLimiter,
    uploadLimiter,
    loginLimiter,
    registerLimiter,
    trialLimiter,
    passwordLimiter,
    inviteLimiter,
    invoiceEmailLimiter,
    feedbackLimiter,
    rsvpLimiter,
    rsvpViewLimiter,
    inquiryLimiter,
    inquiryViewLimiter,
    calendarFeedLimiter,
    searchLimiter
};
