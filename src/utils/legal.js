/**
 * The business details the Terms and Privacy pages name, in one place. Each one can be set in
 * the environment; until all three are, the pages show a placeholder and say they are a draft.
 */

/** When the Terms or Privacy text last changed; shown on both pages. Update with the text. */
const LEGAL_UPDATED_ON = '2026-12-04';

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
        const value = process.env[env]?.trim();
        details[key] = value || placeholder;
        if (!value) isDraft = true;
    }
    return {
        ...details,
        hasEmail: Boolean(process.env.LEGAL_CONTACT_EMAIL?.trim()),
        isDraft,
        updatedOn: LEGAL_UPDATED_ON
    };
};

export { LEGAL_SECTIONS, LEGAL_UPDATED_ON, legalDetails };
