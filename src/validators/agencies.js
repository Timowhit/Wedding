import { AGENCY_NAME_MAX } from '../constants.js';
import { EMAIL_MAX, checkText, collectErrors, isEmail, readText } from './common.js';

// Company invite tokens: 32 random bytes in base64url (AGENCY_INVITE_TOKEN_BYTES).
const AGENCY_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/**
 * A planning company's name (creating or renaming it).
 * @param {object} [body] - req.body
 * @returns {{values: {name: string}, data: {name: string}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateAgencyName = (body = {}) => {
    const values = { name: readText(body.name) };
    const { errors, fail } = collectErrors();
    checkText(fail, 'name', values.name, { required: true, max: AGENCY_NAME_MAX });
    return { values, data: { name: values.name }, errors };
};

/**
 * An invite for a planner to join the company: a required email.
 * @param {object} [body] - req.body
 * @returns {{values: {email: string}, data: {email: string}, errors: Array<{field: string, key: string}>}}
 */
const validateAgencyInvite = (body = {}) => {
    const values = { email: readText(body.email).toLowerCase() };
    const { errors, fail } = collectErrors();
    if (values.email.length === 0) fail('email', 'validation.required');
    else if (values.email.length > EMAIL_MAX || !isEmail(values.email)) fail('email', 'validation.email');
    return { values, data: { email: values.email }, errors };
};

/**
 * Whether a value has the shape of a company invite token (checked before any lookup).
 * @param {unknown} value
 * @returns {boolean}
 */
const isAgencyToken = (value) => typeof value === 'string' && AGENCY_TOKEN_PATTERN.test(value);

export { validateAgencyName, validateAgencyInvite, isAgencyToken };
