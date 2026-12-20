import { LEAD_PICKABLE_STAGES, WEDDING_NAME_MAX } from '../constants.js';
import {
    EMAIL_MAX,
    checkText,
    collectErrors,
    isEmail,
    isUuid,
    isValidDate,
    parseMoney,
    readChoice,
    readText
} from './common.js';

const WHOLE_NUMBER = /^\d+$/;
const MAX_LEAD_GUESTS = 10_000;
const LEAD_LIMITS = Object.freeze({ name: WEDDING_NAME_MAX, email: EMAIL_MAX, phone: 50, source: 200, notes: 2000 });
const FIELDS = [
    'name',
    'email',
    'phone',
    'wedding_date',
    'guests',
    'budget',
    'source',
    'follow_up_on',
    'notes',
    'stage'
];

/**
 * A lead as typed on the add or edit form. Only the stages a planner can pick are accepted:
 * "booked" comes from booking the lead, which creates its wedding.
 * @param {object} [body] - req.body
 * @returns {{values: object, data: {name: string, email: string|null, phone: string|null, weddingDate: string|null, guests: number|null, budget: number|null, source: string|null, followUpOn: string|null, notes: string|null, stage: string}, errors: Array}}
 */
const validateLead = (body = {}) => {
    const values = Object.fromEntries(FIELDS.map((field) => [field, readText(body[field])]));
    values.email = values.email.toLowerCase();
    const { errors, fail } = collectErrors();

    checkText(fail, 'name', values.name, { required: true, max: LEAD_LIMITS.name });
    if (values.email !== '' && (values.email.length > EMAIL_MAX || !isEmail(values.email)))
        fail('email', 'validation.email');
    for (const field of ['phone', 'source', 'notes'])
        checkText(fail, field, values[field], { max: LEAD_LIMITS[field] });
    for (const field of ['wedding_date', 'follow_up_on']) {
        if (values[field] !== '' && !isValidDate(values[field])) fail(field, 'validation.date');
    }
    const guests = values.guests === '' ? null : Number(values.guests);
    if (guests !== null && (!WHOLE_NUMBER.test(values.guests) || guests < 1 || guests > MAX_LEAD_GUESTS))
        fail('guests', 'leads.guestsNumber', { max: MAX_LEAD_GUESTS });
    const budget = values.budget === '' ? null : parseMoney(values.budget);
    if (values.budget !== '' && budget === null) fail('budget', 'validation.amount');
    const stage = readChoice(values.stage, LEAD_PICKABLE_STAGES);
    if (!stage) fail('stage', 'validation.choice');

    const orNull = (text) => (text === '' ? null : text);
    return {
        values,
        data: {
            name: values.name,
            email: orNull(values.email),
            phone: orNull(values.phone),
            weddingDate: orNull(values.wedding_date),
            guests,
            budget,
            source: orNull(values.source),
            followUpOn: orNull(values.follow_up_on),
            notes: orNull(values.notes),
            stage
        },
        errors
    };
};

/**
 * The lead ids ticked for "Delete selected": a form sends one field per tick, so one id arrives
 * as a string and several as an array. Anything that is not an id is dropped, repeats count once.
 * @param {unknown} raw - req.body.lead_ids
 * @param {number} max - More than this is refused rather than cut short.
 * @returns {{ ids: string[], tooMany: boolean }}
 */
const readLeadIds = (raw, max) => {
    const ids = [...new Set((Array.isArray(raw) ? raw : [raw]).filter(isUuid))];
    return ids.length > max ? { ids: [], tooMany: true } : { ids, tooMany: false };
};

export { validateLead, readLeadIds, LEAD_LIMITS, MAX_LEAD_GUESTS };
