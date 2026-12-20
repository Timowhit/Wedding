import { randomBytes } from 'node:crypto';
import { FORM_TOKEN_FIELD, INQUIRY_DAILY_LIMIT, INQUIRY_EMBED_TOKEN_MS } from '../constants.js';
import { createFormLead, findInquiryPlanner, setInquiryFields, setInquiryForm } from '../models/leads.js';
import { isStripeConfigured } from '../services/stripe.js';
import { sendInBackground } from '../services/email.js';
import { hasFeature, planAccess } from '../utils/billing.js';
import { notifyInquiry } from '../services/notifications.js';
import { setFlash } from '../utils/flash.js';
import { formToken, isFormToken } from '../utils/form-token.js';
import { todayIso } from '../utils/today.js';
import { readChoice, readText } from '../validators/common.js';
import { MAX_LEAD_GUESTS } from '../validators/leads.js';
import {
    INQUIRY_FIELD_LABELS,
    INQUIRY_KEY_BYTES,
    INQUIRY_LIMITS,
    TRAP_FIELD,
    askedInquiryFields,
    isInquiryKey,
    isTrapped,
    readInquiryFields,
    validateInquiry
} from '../validators/inquiry.js';

const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
const FORM_ACTIONS = ['on', 'new', 'off'];
const ACTION_FLASH = { on: 'inquiryForm.turnedOn', new: 'inquiryForm.replaced', off: 'inquiryForm.turnedOff' };

const EMPTY_INQUIRY = Object.freeze({
    name: '',
    email: '',
    phone: '',
    wedding_date: '',
    guests: '',
    budget: '',
    message: ''
});

const renderInquiry = (
    req,
    res,
    planner,
    { status = 200, values = EMPTY_INQUIRY, errors = [], full = false, expired = false, embed = false } = {}
) => {
    const name = planner.name ?? req.t('inquiry.yourPlanner');
    // Reached only through the planner's link: kept out of search results and shared caches.
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' });
    // A public page: it must not tell a signed-in visitor's offline copies that the wedding changed.
    res.locals.publicPage = true;
    res.status(status).render('inquiry', {
        title: req.t('inquiry.title', { name }),
        plannerName: name,
        key: req.params.key,
        sent: req.query.sent === '1' && status === 200,
        full,
        expired,
        values,
        asked: askedInquiryFields(planner.fields),
        errors: errors.map((error) => ({ ...error, label: req.t(INQUIRY_FIELD_LABELS[error.field]) })),
        limits: INQUIRY_LIMITS,
        maxGuests: MAX_LEAD_GUESTS,
        trapField: TRAP_FIELD,
        // Framed on the planner's own site (CLD-026): no site header or footer, and a signed token
        // in place of the session's CSRF token, which the browser does not send there.
        embed,
        formAction: `/inquire/${req.params.key}${embed ? '/embed' : ''}`,
        formTokenField: FORM_TOKEN_FIELD,
        formToken: embed ? formToken(embedPurpose(req.params.key)) : null,
        ...(embed ? { bodyClass: 'embed-view' } : {})
    });
};

/** The signed token's purpose: good only for this key's embedded form. */
const embedPurpose = (key) => `inquiry-embed:${key}`;

/**
 * An inquiry sent to a link that was replaced or turned off while the couple was typing: nothing
 * is saved (there is no planner to send it to), but what they wrote is shown so it isn't lost.
 */
const renderGone = (req, res, values) => {
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' });
    res.locals.publicPage = true;
    res.status(HTTP_NOT_FOUND).render('inquiry-gone', { title: req.t('inquiry.goneTitle'), values });
};

/**
 * The planner for the key in the URL, or null: malformed keys are never looked up, and a planner
 * whose plan no longer has leads (Solo, or a trial or plan that ended) takes no inquiries, as if
 * the form were off. It comes back as it was once they have a plan with leads again.
 */
const routePlanner = async (req) => {
    if (!isInquiryKey(req.params.key)) return null;
    const planner = await findInquiryPlanner(req.params.key);
    if (!planner || !hasFeature(planAccess(planner.owner, { configured: isStripeConfigured() }), 'leads')) return null;
    return planner;
};

/** GET /inquire/:key (public): the planner's inquiry form, or the thank-you after sending. */
const showInquiry = async (req, res, next) => {
    const planner = await routePlanner(req);
    if (!planner) return next();
    renderInquiry(req, res, planner);
};

/** GET /inquire/:key/embed (public): the same form, made to sit in the planner's own website. */
const showInquiryEmbed = async (req, res, next) => {
    const planner = await routePlanner(req);
    if (!planner) return next();
    renderInquiry(req, res, planner, { embed: true });
};

/** Adds an inquiry to the planner's leads, from the full page or the embedded form. */
const saveInquiry = async (req, res, next, { embed }) => {
    const planner = await routePlanner(req);
    if (!planner) {
        const { values } = validateInquiry(req.body);
        const typed = Object.values(values).some((value) => value !== '');
        return typed && isInquiryKey(req.params.key) && !isTrapped(req.body) ? renderGone(req, res, values) : next();
    }
    // The page sat open too long (or cookies are blocked on the full page): nothing is saved without
    // a valid token, but the couple gets their form back, with a fresh token, instead of a dead end.
    const asked = askedInquiryFields(planner.fields);
    const tokenFailed = embed
        ? !isFormToken(embedPurpose(req.params.key), req.body?.[FORM_TOKEN_FIELD], INQUIRY_EMBED_TOKEN_MS)
        : req.csrfFailed;
    if (tokenFailed) {
        const { values } = validateInquiry(req.body, asked);
        return renderInquiry(req, res, planner, { status: HTTP_FORBIDDEN, values, expired: true, embed });
    }
    const thanks = `/inquire/${req.params.key}${embed ? '/embed' : ''}?sent=1`;
    // A bot filled the hidden field: thank it as usual so it learns nothing, and save nothing.
    if (isTrapped(req.body)) {
        // Counted in the logs (never what was sent), to see how much the trap catches.
        console.info('Inquiry form: a post that filled the trap field was dropped.');
        return res.redirect(thanks);
    }
    const { values, data, errors } = validateInquiry(req.body, asked);
    if (errors.length > 0) return renderInquiry(req, res, planner, { status: 400, values, errors, embed });
    const lead = await createFormLead(planner.id, data, todayIso(), INQUIRY_DAILY_LIMIT);
    if (!lead) return renderInquiry(req, res, planner, { status: HTTP_TOO_MANY_REQUESTS, values, full: true, embed });
    // The couple is thanked at once; the planner's email goes out after, once per inquiry.
    if (!lead.repeat) {
        sendInBackground(() =>
            notifyInquiry(planner.id, {
                id: lead.id,
                name: data.name,
                weddingDate: data.weddingDate,
                guests: data.guests
            })
        );
    }
    res.redirect(thanks);
};

/** POST /inquire/:key (public): adds the inquiry to the planner's leads. */
const processInquiry = (req, res, next) => saveInquiry(req, res, next, { embed: false });

/** POST /inquire/:key/embed (public): the same, from the form framed on the planner's website. */
const processInquiryEmbed = (req, res, next) => saveInquiry(req, res, next, { embed: true });

/** POST /leads/form (planner): turns the inquiry form on, gives it a new link, or turns it off (keeping its link). */
const processInquiryForm = async (req, res, next) => {
    const action = readChoice(readText(req.body?.action), FORM_ACTIONS);
    if (!action) return next();
    await setInquiryForm(req.session.user.id, action, randomBytes(INQUIRY_KEY_BYTES).toString('base64url'));
    setFlash(req, 'success', ACTION_FLASH[action]);
    res.redirect('/leads');
};

/** POST /leads/form/fields (planner): which optional questions the inquiry form asks (CLD-026). */
const processInquiryFields = async (req, res) => {
    await setInquiryFields(req.session.user.id, readInquiryFields(req.body));
    setFlash(req, 'success', 'inquiryForm.fieldsSaved');
    res.redirect('/leads');
};

export { showInquiry, showInquiryEmbed, processInquiry, processInquiryEmbed, processInquiryForm, processInquiryFields };
