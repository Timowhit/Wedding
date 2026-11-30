import { RSVP_TOKEN_BYTES } from '../constants.js';
import { checkText, collectErrors, isValidDate, readText } from './common.js';
import { LIMITS as PLANNING_LIMITS } from './planning.js';

/** The two answers a guest gives, mapped to the RSVP statuses the guest list uses. */
const ATTENDING = Object.freeze({ yes: 'Confirmed', no: 'Declined' });

/**
 * A guest's answer from their RSVP link. Only these fields are read: a guest can't rename
 * themselves or set any other status.
 * @param {object} [body] - req.body
 * @param {{plusOneAllowed: boolean}} guest - Whether this guest may bring (and name) a plus-one.
 * @returns {{values: object, data: {rsvp: string, meal: string|null, diet: string|null, accessibility: string|null, plusOne: string|null}, errors: Array}}
 */
const validateRsvpAnswer = (body = {}, { plusOneAllowed }) => {
    const values = Object.fromEntries(
        ['attending', 'meal', 'diet', 'accessibility', 'plus_one'].map((field) => [field, readText(body[field])])
    );
    const { errors, fail } = collectErrors();
    if (!Object.hasOwn(ATTENDING, values.attending)) fail('attending', 'rsvpPage.chooseOne');
    checkText(fail, 'meal', values.meal, { max: PLANNING_LIMITS.meal });
    checkText(fail, 'diet', values.diet, { max: PLANNING_LIMITS.diet });
    checkText(fail, 'accessibility', values.accessibility, { max: PLANNING_LIMITS.accessibility });
    if (plusOneAllowed) checkText(fail, 'plus_one', values.plus_one, { max: PLANNING_LIMITS.plusOne });
    const orNull = (text) => (text === '' ? null : text);
    return {
        values,
        data: {
            rsvp: ATTENDING[values.attending] ?? null,
            meal: orNull(values.meal),
            diet: orNull(values.diet),
            accessibility: orNull(values.accessibility),
            plusOne: plusOneAllowed ? orNull(values.plus_one) : null
        },
        errors
    };
};

/**
 * The closing date for answers through RSVP links; empty means no closing date.
 * @param {object} [body] - req.body
 * @returns {{values: {rsvp_closes_on: string}, data: {closesOn: string|null}, errors: Array}}
 */
const validateRsvpSettings = (body = {}) => {
    const values = { rsvp_closes_on: readText(body.rsvp_closes_on) };
    const { errors, fail } = collectErrors();
    if (values.rsvp_closes_on !== '' && !isValidDate(values.rsvp_closes_on)) fail('rsvp_closes_on', 'validation.date');
    return { values, data: { closesOn: values.rsvp_closes_on || null }, errors };
};

// base64url of RSVP_TOKEN_BYTES, without padding; anything else is never looked up.
const RSVP_TOKEN_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${Math.ceil((RSVP_TOKEN_BYTES * 4) / 3)}}$`);

/**
 * @param {unknown} value - The token from the URL.
 * @returns {boolean} True when it has the shape of an RSVP token.
 */
const isRsvpToken = (value) => typeof value === 'string' && RSVP_TOKEN_PATTERN.test(value);

export { validateRsvpAnswer, validateRsvpSettings, isRsvpToken };
