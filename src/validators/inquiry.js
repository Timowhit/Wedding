import { LEAD_LIMITS, validateLead } from './leads.js';
import { readText } from './common.js';

/** Bytes of randomness in an inquiry link's key (22 base64url characters). */
const INQUIRY_KEY_BYTES = 16;
const INQUIRY_KEY = /^[A-Za-z0-9_-]{22}$/;
const FIELDS = ['name', 'email', 'phone', 'wedding_date', 'guests', 'budget', 'message'];

/**
 * Whether text has the shape of an inquiry link's key (anything else is never looked up).
 * @param {unknown} key
 * @returns {boolean}
 */
const isInquiryKey = (key) => typeof key === 'string' && INQUIRY_KEY.test(key);

/**
 * An inquiry sent through a planner's public form: the lead fields a couple can fill in, with
 * an email required so the planner can answer. The message becomes the lead's notes.
 * @param {object} [body] - req.body
 * @returns {{values: object, data: {name: string, email: string, phone: string|null, weddingDate: string|null, guests: number|null, budget: number|null, notes: string|null}, errors: Array}}
 */
const validateInquiry = (body = {}) => {
    const lead = validateLead({ ...body, notes: body.message, source: '', follow_up_on: '', stage: 'inquiry' });
    const values = Object.fromEntries(FIELDS.map((field) => [field, readText(body[field])]));
    values.email = lead.values.email;
    const errors = lead.errors.map((error) => (error.field === 'notes' ? { ...error, field: 'message' } : error));
    if (values.email === '') errors.push({ field: 'email', key: 'validation.required' });
    const { name, email, phone, weddingDate, guests, budget, notes } = lead.data;
    return { values, data: { name, email, phone, weddingDate, guests, budget, notes }, errors };
};

/**
 * The hidden trap field's name. It means nothing to browsers, so autofill leaves it empty (a
 * field named "website" could be filled in for a real couple).
 */
const TRAP_FIELD = 'fp_extra';

/**
 * Whether a bot filled the form's hidden trap field (people never see it).
 * @param {object} [body] - req.body
 * @returns {boolean}
 */
const isTrapped = (body = {}) => readText(body[TRAP_FIELD]) !== '';

export { INQUIRY_KEY_BYTES, TRAP_FIELD, LEAD_LIMITS as INQUIRY_LIMITS, isInquiryKey, isTrapped, validateInquiry };
