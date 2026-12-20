import { assignableRoles } from '../models/weddings.js';
import { WEDDING_NAME_MAX } from '../constants.js';
import { canonicalTimeZone } from '../utils/today.js';
import { EMAIL_MAX, checkText, collectErrors, isEmail, isUuid, isValidDate, readChoice, readText } from './common.js';

const INVITE_LINK_MAX = 500;
const TOKEN_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Validates an optional YYYY-MM-DD date field.
 * @returns {string|null} The date, or null when empty.
 */
const checkOptionalDate = (fail, field, value) => {
    if (value.length === 0) return null;
    if (!isValidDate(value)) fail(field, 'validation.date');
    return value;
};

/**
 * Wedding name, date and time zone (settings page and the "new wedding" forms). An empty time
 * zone means the app's zone (APP_TIME_ZONE); a known one is stored in the runtime's spelling.
 * @param {object} [body] - req.body
 * @returns {{values: {name: string, wedding_date: string, time_zone: string}, data: {name: string, weddingDate: string|null, timeZone: string|null}, errors: Array}}
 */
const validateWedding = (body = {}) => {
    const values = {
        name: readText(body.name),
        wedding_date: readText(body.wedding_date),
        time_zone: readText(body.time_zone)
    };
    const { errors, fail } = collectErrors();

    checkText(fail, 'name', values.name, { required: true, max: WEDDING_NAME_MAX });
    const weddingDate = checkOptionalDate(fail, 'wedding_date', values.wedding_date);
    const timeZone = values.time_zone === '' ? null : canonicalTimeZone(values.time_zone);
    if (values.time_zone !== '' && !timeZone) fail('time_zone', 'validation.timeZone');

    return { values, data: { name: values.name, weddingDate, timeZone }, errors };
};

/** A name as compared for deletion: spaces collapsed and case ignored, so a typed name need not be exact. */
const comparableName = (name) => name.replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/**
 * The typed confirmation before a wedding is deleted: it must be the wedding's name.
 * @param {object} [body] - req.body
 * @param {string} name - The wedding's name.
 * @returns {{values: {confirm_name: string}, data: {}, errors: Array}}
 */
const validateDeleteWedding = (body = {}, name = '') => {
    const values = { confirm_name: readText(body.confirm_name) };
    const { errors, fail } = collectErrors();
    if (values.confirm_name.length === 0 || comparableName(values.confirm_name) !== comparableName(name)) {
        fail('confirm_name', 'settings.deleteNameMismatch', { name });
    }
    return { values, data: {}, errors };
};

/**
 * Only the date (dashboard form). An empty value clears the date.
 * @param {object} [body] - req.body
 * @returns {{weddingDate: string|null, errors: Array}}
 */
const validateWeddingDate = (body = {}) => {
    const { errors, fail } = collectErrors();
    const weddingDate = checkOptionalDate(fail, 'wedding_date', readText(body.wedding_date));
    return { weddingDate, errors };
};

/**
 * Email invite form. An empty email means "create a share link".
 * @param {object} [body] - req.body
 * @param {{planner_managed?: boolean}} [wedding] - Decides which roles may be given (see assignableRoles).
 * @returns {{values: {email: string, role: string}, data: {email: string|null, role: string}, errors: Array}}
 */
const validateInvite = (body = {}, wedding = {}) => {
    const values = { email: readText(body.email).toLowerCase(), role: readText(body.role) };
    const { errors, fail } = collectErrors();

    if (values.email.length > 0 && (values.email.length > EMAIL_MAX || !isEmail(values.email))) {
        fail('email', 'validation.email');
    }
    const role = readChoice(values.role, assignableRoles(wedding));
    if (!role) fail('role', 'validation.choice');

    return { values, data: { email: values.email || null, role }, errors };
};

/**
 * "Bring in your planner": an optional planner email and the owner's explicit confirmation.
 * @param {object} [body] - req.body
 * @returns {{values: {email: string}, data: {email: string|null}, errors: Array}}
 */
const validateHandover = (body = {}) => {
    const values = { email: readText(body.email).toLowerCase() };
    const { errors, fail } = collectErrors();
    if (values.email.length > 0 && (values.email.length > EMAIL_MAX || !isEmail(values.email))) {
        fail('email', 'validation.email');
    }
    if (body.confirm !== 'yes') fail('confirm', 'settings.handoverConfirmRequired');
    return { values, data: { email: values.email || null }, errors };
};

/**
 * @param {object} [body] - req.body
 * @param {{planner_managed?: boolean}} [wedding]
 * @returns {'client'|'editor'|'viewer'|null}
 */
const readAssignableRole = (body = {}, wedding = {}) => readChoice(readText(body.role), assignableRoles(wedding));

/**
 * Pulls an invite token out of a pasted link (".../invite/<token>" or "?token=<token>") or a bare token.
 * @param {unknown} value
 * @returns {string|null} The lower-cased token, or null.
 */
const extractInviteToken = (value) => {
    const text = readText(value);
    if (text.length === 0 || text.length > INVITE_LINK_MAX) return null;
    const match = text.match(TOKEN_PATTERN);
    return match && isUuid(match[0]) ? match[0].toLowerCase() : null;
};

/**
 * The owner's "give this vendor access" form: a personal invite, so the email is required, and it
 * must not be the owner's own or belong to someone already in the wedding (accepting would change
 * nothing and use the invite up).
 * @param {object} [body] - req.body
 * @param {{ownEmail: string, memberEmails: string[]}} people - Emails, any case.
 * @returns {{values: {email: string}, data: {email: string}, errors: Array}}
 */
const validateVendorInvite = (body = {}, { ownEmail, memberEmails }) => {
    const values = { email: readText(body.email).toLowerCase() };
    const { errors, fail } = collectErrors();
    if (!isEmail(values.email)) fail('invite_email', 'validation.email');
    else if (values.email === ownEmail.toLowerCase()) fail('invite_email', 'settings.inviteSelf');
    else if (memberEmails.some((email) => email.toLowerCase() === values.email))
        fail('invite_email', 'vendorAccess.alreadyMember', { email: values.email });
    return { values, data: { email: values.email }, errors };
};

export {
    validateDeleteWedding,
    validateVendorInvite,
    validateHandover,
    WEDDING_NAME_MAX,
    validateWedding,
    validateWeddingDate,
    validateInvite,
    readAssignableRole,
    extractInviteToken
};
