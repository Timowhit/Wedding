import { TRIAL_DAYS } from '../constants.js';
import { isEmail } from '../validators/common.js';

/**
 * The business details the Terms and Privacy pages name, in one place. Each one can be set in
 * the environment; until all three are, the pages show a placeholder and say they are a draft.
 */

/** When the Terms or Privacy text last changed; shown on both pages. Update with the text. */
const LEGAL_UPDATED_ON = '2026-12-20';

const LEGAL_SETTINGS = Object.freeze([
    { key: 'businessName', env: 'LEGAL_BUSINESS_NAME', placeholder: '[Business name]' },
    { key: 'contactEmail', env: 'LEGAL_CONTACT_EMAIL', placeholder: '[Contact email]' },
    { key: 'jurisdiction', env: 'LEGAL_JURISDICTION', placeholder: '[State/Country]' }
]);

/** Sections of each page, in order; each has `legal.<page>.<section>.heading` and `.body` keys. */
const LEGAL_SECTIONS = Object.freeze({
    terms: Object.freeze([
        'service',
        'accounts',
        'plans',
        'content',
        'clients',
        'use',
        'availability',
        'liability',
        'ending',
        'law'
    ]),
    privacy: Object.freeze(['collect', 'use', 'share', 'cookies', 'keep', 'rights', 'children', 'changes'])
});

/**
 * The business details for the legal pages, read from the environment on each call.
 * @returns {{businessName: string, contactEmail: string, jurisdiction: string, hasEmail: boolean, isDraft: boolean, updatedOn: string}}
 */
const legalDetails = () => {
    const details = {};
    let isDraft = false;
    for (const { key, env, placeholder } of LEGAL_SETTINGS) {
        let value = process.env[env]?.trim();
        // A contact address that is not an email (a typo, a name) would be shown as a broken mailto link.
        if (key === 'contactEmail' && value && !isEmail(value.toLowerCase())) value = '';
        details[key] = value || placeholder;
        if (!value) isDraft = true;
    }
    return {
        ...details,
        hasEmail: details.contactEmail !== LEGAL_SETTINGS[1].placeholder,
        isDraft,
        trialDays: TRIAL_DAYS,
        updatedOn: LEGAL_UPDATED_ON
    };
};

/**
 * What to warn about at startup while the legal pages are still a draft (a missing or invalid
 * business name, contact email or jurisdiction), so production does not run on placeholder terms.
 * @returns {string|null} A warning naming the settings to fix, or null when the pages are complete.
 */
const legalDraftWarning = () => {
    const legal = legalDetails();
    if (!legal.isDraft) return null;
    const missing = LEGAL_SETTINGS.filter(({ key, placeholder }) => legal[key] === placeholder).map(({ env }) => env);
    return `The Terms and Privacy pages are a draft: set ${missing.join(', ')} (LEGAL_CONTACT_EMAIL must be an email address).`;
};

export { LEGAL_SECTIONS, LEGAL_UPDATED_ON, legalDetails, legalDraftWarning };
