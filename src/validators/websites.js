import { checkText, collectErrors, readText } from './common.js';

const LIMITS = Object.freeze({
    headline: 200,
    welcome: 2000,
    venueName: 200,
    venueAddress: 300,
    travel: 2000,
    stay: 2000
});
const SLUG_MIN = 3;
const SLUG_MAX = 60;
const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Words that could be mistaken for the site's own pages. */
const RESERVED_SLUGS = Object.freeze(['admin', 'api', 'app', 'help', 'login', 'new', 'settings', 'support', 'www']);

/**
 * The website form. The address (slug) is lower-case letters, digits and single hyphens.
 * @param {object} [body] - req.body
 * @returns {{values: object, data: {slug: string, published: boolean, headline: string|null, welcome: string|null, venueName: string|null, venueAddress: string|null, travel: string|null, stay: string|null, showSchedule: boolean}, errors: Array}}
 */
const validateWebsite = (body = {}) => {
    const values = Object.fromEntries(
        ['slug', 'headline', 'welcome', 'venue_name', 'venue_address', 'travel', 'stay'].map((field) => [
            field,
            readText(body[field])
        ])
    );
    // Addresses are lower-case; one typed with capitals (from a printed card) is the same address.
    values.slug = values.slug.toLowerCase();
    values.published = body.published === 'on';
    values.show_schedule = body.show_schedule === 'on';
    const { errors, fail } = collectErrors();
    if (values.slug === '') fail('slug', 'validation.required');
    else if (values.slug.length < SLUG_MIN || values.slug.length > SLUG_MAX || !SLUG_PATTERN.test(values.slug))
        fail('slug', 'website.slugShape', { min: SLUG_MIN, max: SLUG_MAX });
    else if (RESERVED_SLUGS.includes(values.slug)) fail('slug', 'website.slugReserved');
    checkText(fail, 'headline', values.headline, { max: LIMITS.headline });
    checkText(fail, 'welcome', values.welcome, { max: LIMITS.welcome });
    checkText(fail, 'venue_name', values.venue_name, { max: LIMITS.venueName });
    checkText(fail, 'venue_address', values.venue_address, { max: LIMITS.venueAddress });
    checkText(fail, 'travel', values.travel, { max: LIMITS.travel });
    checkText(fail, 'stay', values.stay, { max: LIMITS.stay });
    const orNull = (text) => (text === '' ? null : text);
    return {
        values,
        data: {
            slug: values.slug,
            published: values.published,
            headline: orNull(values.headline),
            welcome: orNull(values.welcome),
            venueName: orNull(values.venue_name),
            venueAddress: orNull(values.venue_address),
            travel: orNull(values.travel),
            stay: orNull(values.stay),
            showSchedule: values.show_schedule
        },
        errors
    };
};

/**
 * Whether a value from the URL has the shape of a website address, in any case (never looked up otherwise).
 * @param {unknown} value - The address from the URL.
 * @returns {boolean} True when it has the shape of a website address (never looked up otherwise).
 */
const isSlug = (value) =>
    typeof value === 'string' &&
    value.length >= SLUG_MIN &&
    value.length <= SLUG_MAX &&
    SLUG_PATTERN.test(value.toLowerCase());

/**
 * A first suggestion for the address, from the wedding's name ("Ana & Luis" -> "ana-luis").
 * @param {string} name
 * @returns {string} Possibly empty, when the name has no usable letters.
 */
const suggestSlug = (name) =>
    name
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, SLUG_MAX)
        .replace(/-+$/, '');

export { validateWebsite, isSlug, suggestSlug };
