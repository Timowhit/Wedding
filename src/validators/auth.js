import {
    CUSTOM_BACKGROUNDS,
    CUSTOM_PALETTE,
    INVOICE_CURRENCIES,
    MONTHLY_HOURS_MAX,
    PALETTES,
    THEME_MODES
} from '../constants.js';
import { colorsKey } from '../themes.js';
import { isSupportedLanguage } from '../i18n/index.js';
import { EMAIL_MAX, checkText, collectErrors, isEmail, readChoice, readHex, readText } from './common.js';

const NAME_MAX = 80;
const BUSINESS_NAME_MAX = 120;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200; // stops absurdly long passwords from tying up the hasher
const WHOLE_NUMBER = /^\d{1,4}$/;

/** Raw (untrimmed) string or ''. Passwords are never trimmed. */
const readSecret = (value) => (typeof value === 'string' ? value : '');

/**
 * Checks a new password's length and that it matches its confirmation.
 * @param {(field: string, key: string, vars?: object) => void} fail
 * @param {string} password
 * @param {string} confirmation
 * @param {string} [field]
 */
const checkNewPassword = (fail, password, confirmation, field = 'password') => {
    if (password.length < PASSWORD_MIN) fail(field, 'validation.passwordTooShort', { min: PASSWORD_MIN });
    else if (password.length > PASSWORD_MAX) fail(field, 'validation.tooLong', { max: PASSWORD_MAX });
    if (password !== confirmation) fail('confirm_password', 'validation.passwordMismatch');
};

/**
 * @param {object} [body] - req.body
 * @returns {{values: {email: string}, password: string, errors: Array}}
 */
const validateLogin = (body = {}) => {
    const values = { email: readText(body.email).toLowerCase() };
    const password = readSecret(body.password);
    const { errors, fail } = collectErrors();

    checkText(fail, 'email', values.email, { required: true, max: EMAIL_MAX });
    if (password.length === 0) fail('password', 'validation.required');
    else if (password.length > PASSWORD_MAX) fail('password', 'validation.tooLong', { max: PASSWORD_MAX });

    return { values, password, errors };
};

/**
 * @param {object} [body] - req.body
 * @returns {{values: {name: string, email: string, business_name: string}, password: string, errors: Array}}
 *          Values to show again on error (never the password) plus the password itself.
 *          business_name is only used for planner sign-ups.
 */
const validateRegistration = (body = {}) => {
    const values = {
        name: readText(body.name),
        email: readText(body.email).toLowerCase(),
        business_name: readText(body.business_name)
    };
    const password = readSecret(body.password);
    const { errors, fail } = collectErrors();

    checkText(fail, 'name', values.name, { required: true, max: NAME_MAX });
    if (checkText(fail, 'email', values.email, { required: true, max: EMAIL_MAX }) && !isEmail(values.email)) {
        fail('email', 'validation.email');
    }
    checkNewPassword(fail, password, readSecret(body.confirm_password));
    checkText(fail, 'business_name', values.business_name, { max: BUSINESS_NAME_MAX });

    return { values, password, errors };
};

/**
 * @param {object} [body] - req.body
 * @returns {{values: {display_name: string, language: string}, data: {displayName: string, language: string}, errors: Array}}
 */
const validateProfile = (body = {}) => {
    const values = { display_name: readText(body.display_name), language: readText(body.language) };
    const { errors, fail } = collectErrors();

    checkText(fail, 'display_name', values.display_name, { required: true, max: NAME_MAX });
    if (!isSupportedLanguage(values.language)) fail('language', 'validation.choice');

    return { values, data: { displayName: values.display_name, language: values.language }, errors };
};

/**
 * @param {object} [body] - req.body
 * @param {boolean} hasPassword - False for Google-only accounts, which set a first password without a current one.
 * @returns {{currentPassword: string, newPassword: string, errors: Array}}
 */
const validatePasswordChange = (body = {}, hasPassword = true) => {
    const currentPassword = readSecret(body.current_password);
    const newPassword = readSecret(body.new_password);
    const { errors, fail } = collectErrors();

    if (hasPassword && currentPassword.length === 0) fail('current_password', 'validation.required');
    checkNewPassword(fail, newPassword, readSecret(body.confirm_password), 'new_password');

    return { currentPassword, newPassword, errors };
};

/**
 * Deleting one's own account (CLD-029): the account's email typed as confirmation (works without
 * JavaScript, and for an account that signs in only with Google), plus the current password when
 * the account has one.
 * @param {object} [body] - req.body
 * @param {{email: string, hasPassword: boolean}} account - The signed-in account.
 * @returns {{values: {confirm_email: string}, currentPassword: string, errors: Array}}
 */
const validateDeleteAccount = (body = {}, { email, hasPassword }) => {
    const values = { confirm_email: readText(body.confirm_email) };
    const currentPassword = readSecret(body.current_password);
    const { errors, fail } = collectErrors();

    if (values.confirm_email.toLowerCase() !== email.toLowerCase())
        fail('confirm_email', 'settings.deleteAccountMismatch', { email });
    if (hasPassword && currentPassword.length === 0) fail('current_password', 'validation.required');
    else if (currentPassword.length > PASSWORD_MAX)
        fail('current_password', 'validation.tooLong', { max: PASSWORD_MAX });

    return { values, currentPassword, errors };
};

/**
 * A change of the account's email address, confirmed with the current password (CLD-030).
 * @param {object} [body] - req.body
 * @returns {{values: {email: string}, currentPassword: string, errors: Array}} email is lowercased,
 *     as at sign-up, so the UNIQUE index and sign-in see one spelling.
 */
const validateEmailChange = (body = {}) => {
    const values = { email: readText(body.email).toLowerCase() };
    const currentPassword = readSecret(body.current_password);
    const { errors, fail } = collectErrors();

    if (checkText(fail, 'email', values.email, { required: true, max: EMAIL_MAX }) && !isEmail(values.email))
        fail('email', 'validation.email');
    if (currentPassword.length === 0) fail('current_password', 'validation.required');
    else if (currentPassword.length > PASSWORD_MAX)
        fail('current_password', 'validation.tooLong', { max: PASSWORD_MAX });

    return { values, currentPassword, errors };
};

/**
 * Which kind of account a sign-up creates ("Start now" as a planner or as a couple).
 * @param {unknown} value - req.query.as or req.body.as
 * @returns {'planner'|'couple'}
 */
const readSignupKind = (value) => (value === 'planner' ? 'planner' : 'couple');

const COLOR_FIELDS = Object.freeze(['primary', 'secondary', 'accent']);

/**
 * A person's colour theme: a palette (or "custom", with three colours and a background choice)
 * and a light/dark mode.
 * @param {object} [body] - req.body
 * @returns {{values: {palette: string, mode: string, primary: string, secondary: string, accent: string, background: string}, data: {palette: string, mode: string, colors: string|null}, errors: Array}}
 */
const validateAppearance = (body = {}) => {
    const values = {
        palette: readText(body.palette),
        mode: readText(body.mode),
        ...Object.fromEntries(COLOR_FIELDS.map((field) => [field, readText(body[field])])),
        background: readText(body.background)
    };
    const { errors, fail } = collectErrors();
    const palette = readChoice(values.palette, [...PALETTES, CUSTOM_PALETTE]);
    const mode = readChoice(values.mode, THEME_MODES);
    if (!palette) fail('palette', 'validation.choice');
    if (!mode) fail('mode', 'validation.choice');

    // The colour fields are always on the form; they only have to be valid when they are used.
    let colors = null;
    if (palette === CUSTOM_PALETTE) {
        const hexes = Object.fromEntries(COLOR_FIELDS.map((field) => [field, readHex(values[field])]));
        COLOR_FIELDS.filter((field) => !hexes[field]).forEach((field) => fail(field, 'validation.color'));
        if (!CUSTOM_BACKGROUNDS.includes(values.background)) fail('background', 'validation.choice');
        colors = colorsKey({ ...hexes, background: values.background });
    }
    return { values, data: { palette, mode, colors }, errors };
};

/**
 * A planner's business details, including the currency new invoices are issued in (CLD-035).
 * @param {object} [body] - req.body
 * @param {{currentCurrency?: string}} [current] - Kept when the form sends no currency.
 * @returns {{values: {business_name: string, monthly_hours: string, assistants_void_invoices: boolean, invoice_currency: string}, data: {businessName: string|null, monthlyHours: number|null, assistantsVoidInvoices: boolean, invoiceCurrency: string}, errors: Array}}
 */
const validateBusiness = (body = {}, { currentCurrency = INVOICE_CURRENCIES[0] } = {}) => {
    const values = {
        business_name: readText(body.business_name),
        monthly_hours: readText(body.monthly_hours),
        // A checkbox: present when ticked, absent otherwise.
        assistants_void_invoices: body.assistants_void_invoices === 'on',
        invoice_currency: body.invoice_currency === undefined ? currentCurrency : readText(body.invoice_currency)
    };
    const { errors, fail } = collectErrors();
    checkText(fail, 'business_name', values.business_name, { max: BUSINESS_NAME_MAX });
    if (!readChoice(values.invoice_currency, INVOICE_CURRENCIES)) fail('invoice_currency', 'validation.choice');
    const monthlyHours = values.monthly_hours === '' ? null : Number(values.monthly_hours);
    if (
        monthlyHours !== null &&
        (!WHOLE_NUMBER.test(values.monthly_hours) || monthlyHours < 1 || monthlyHours > MONTHLY_HOURS_MAX)
    )
        fail('monthly_hours', 'settings.monthlyHoursFormat', { max: MONTHLY_HOURS_MAX });
    return {
        values,
        data: {
            businessName: values.business_name || null,
            monthlyHours,
            assistantsVoidInvoices: values.assistants_void_invoices,
            invoiceCurrency: values.invoice_currency
        },
        errors
    };
};

export {
    readSignupKind,
    BUSINESS_NAME_MAX,
    validateAppearance,
    validateBusiness,
    NAME_MAX,
    PASSWORD_MIN,
    PASSWORD_MAX,
    validateLogin,
    validateRegistration,
    validateProfile,
    validatePasswordChange,
    validateDeleteAccount,
    validateEmailChange
};
