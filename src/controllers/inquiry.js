import { randomBytes } from 'node:crypto';
import { createFormLead, findInquiryPlanner, setInquiryKey } from '../models/leads.js';
import { setFlash } from '../utils/flash.js';
import { todayIso } from '../utils/today.js';
import { readChoice, readText } from '../validators/common.js';
import { MAX_LEAD_GUESTS } from '../validators/leads.js';
import { INQUIRY_KEY_BYTES, INQUIRY_LIMITS, isInquiryKey, isTrapped, validateInquiry } from '../validators/inquiry.js';

/** Form inquiries one planner takes in a day: plenty for a business, a ceiling for a flood. */
const MAX_FORM_LEADS_PER_DAY = 50;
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

const renderInquiry = (req, res, planner, { status = 200, values = EMPTY_INQUIRY, errors = [], full = false } = {}) => {
    // Reached only through the planner's link: kept out of search results and shared caches.
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' });
    // A public page: it must not tell a signed-in visitor's offline copies that the wedding changed.
    res.locals.publicPage = true;
    res.status(status).render('inquiry', {
        title: req.t('inquiry.title', { name: planner.name }),
        planner,
        key: req.params.key,
        sent: req.query.sent === '1' && status === 200,
        full,
        values,
        errors,
        limits: INQUIRY_LIMITS,
        maxGuests: MAX_LEAD_GUESTS
    });
};

/** The planner for the key in the URL, or null (malformed keys are never looked up). */
const routePlanner = (req) => (isInquiryKey(req.params.key) ? findInquiryPlanner(req.params.key) : null);

/** GET /inquire/:key (public): the planner's inquiry form, or the thank-you after sending. */
const showInquiry = async (req, res, next) => {
    const planner = await routePlanner(req);
    if (!planner) return next();
    renderInquiry(req, res, planner);
};

/** POST /inquire/:key (public): adds the inquiry to the planner's leads. */
const processInquiry = async (req, res, next) => {
    const planner = await routePlanner(req);
    if (!planner) return next();
    const thanks = `/inquire/${req.params.key}?sent=1`;
    // A bot filled the hidden field: thank it as usual so it learns nothing, and save nothing.
    if (isTrapped(req.body)) return res.redirect(thanks);
    const { values, data, errors } = validateInquiry(req.body);
    if (errors.length > 0) return renderInquiry(req, res, planner, { status: 400, values, errors });
    if (!(await createFormLead(planner.id, data, todayIso(), MAX_FORM_LEADS_PER_DAY))) {
        return renderInquiry(req, res, planner, { status: HTTP_TOO_MANY_REQUESTS, values, full: true });
    }
    res.redirect(thanks);
};

/** POST /leads/form (planner): turns the inquiry form on, gives it a new link, or turns it off. */
const processInquiryForm = async (req, res, next) => {
    const action = readChoice(readText(req.body?.action), FORM_ACTIONS);
    if (!action) return next();
    await setInquiryKey(
        req.session.user.id,
        action === 'off' ? null : randomBytes(INQUIRY_KEY_BYTES).toString('base64url')
    );
    setFlash(req, 'success', ACTION_FLASH[action]);
    res.redirect('/leads');
};

export { showInquiry, processInquiry, processInquiryForm };
