import { INQUIRY_OPTIONAL_FIELDS } from '../constants.js';
import { LEAD_LIMITS, validateLead } from './leads.js';
import { readText } from './common.js';

/** Bytes of randomness in an inquiry link's key (22 base64url characters). */
const INQUIRY_KEY_BYTES = 16;
const INQUIRY_KEY = /^[A-Za-z0-9_-]{22}$/;
const FIELDS = ['name', 'email', 'phone', 'wedding_date', 'guests', 'budget', 'message'];

/** Each field's label on the form, for the error summary and the planner's question picker. */
const INQUIRY_FIELD_LABELS = Object.freeze({
    name: 'field.inquiry_name',
    email: 'field.email',
    phone: 'field.phone',
    wedding_date: 'field.wedding_date',
    guests: 'field.lead_guests',
    budget: 'field.lead_budget',
    message: 'field.inquiry_message'
});

/**
 * Whether text has the shape of an inquiry link's key (anything else is never looked up).
 * @param {unknown} key
 * @returns {boolean}
 */
const isInquiryKey = (key) => typeof key === 'string' && INQUIRY_KEY.test(key);

/**
 * An inquiry sent through a planner's public form: the lead fields a couple can fill in, with
 * an email required so the planner can answer. The message becomes the lead's notes. A question
 * the planner's form does not ask is ignored, even if a post sends it.
 * @param {object} [body] - req.body
 * @param {readonly string[]} [asked] - The optional questions the form asks (INQUIRY_OPTIONAL_FIELDS by default).
 * @returns {{values: object, data: {name: string, email: string, phone: string|null, weddingDate: string|null, guests: number|null, budget: number|null, notes: string|null}, errors: Array}}
 */
const validateInquiry = (body = {}, asked = INQUIRY_OPTIONAL_FIELDS) => {
    const kept = Object.fromEntries(
        FIELDS.map((field) => [
            field,
            INQUIRY_OPTIONAL_FIELDS.includes(field) && !asked.includes(field) ? '' : body[field]
        ])
    );
    const lead = validateLead({ ...kept, notes: kept.message, source: '', follow_up_on: '', stage: 'inquiry' });
    const values = Object.fromEntries(FIELDS.map((field) => [field, readText(kept[field])]));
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

/**
 * The optional questions a planner ticked on their Leads page (checkboxes named `ask_<field>`),
 * in the form's order. Anything else in the post is ignored.
 * @param {object} [body] - req.body
 * @returns {string[]}
 */
const readInquiryFields = (body = {}) => INQUIRY_OPTIONAL_FIELDS.filter((field) => body[`ask_${field}`] === 'on');

/**
 * The questions a stored list asks, keeping only known ones in the form's order (a list from an
 * older or newer version of the app never breaks the form).
 * @param {unknown} stored - users.inquiry_fields
 * @returns {string[]}
 */
const askedInquiryFields = (stored) =>
    Array.isArray(stored)
        ? INQUIRY_OPTIONAL_FIELDS.filter((field) => stored.includes(field))
        : [...INQUIRY_OPTIONAL_FIELDS];

export {
    INQUIRY_FIELD_LABELS,
    INQUIRY_KEY_BYTES,
    TRAP_FIELD,
    LEAD_LIMITS as INQUIRY_LIMITS,
    askedInquiryFields,
    isInquiryKey,
    isTrapped,
    readInquiryFields,
    validateInquiry
};
