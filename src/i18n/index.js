import en from './en.js';
import es from './es.js';
import fr from './fr.js';
import pt from './pt.js';

/**
 * Server-side translations. Every user-facing string lives in en.js (and es.js, fr.js, pt.js) under a dotted key.
 * Strings may contain {placeholders}; values are inserted as plain text and EJS escapes the
 * result, so translations never inject HTML. tests/i18n.test.js checks both files share keys.
 */

const DEFAULT_LANGUAGE = 'en';
// pt is Brazilian Portuguese; Accept-Language pt-PT also lands on it.
const SUPPORTED_LANGUAGES = Object.freeze(['en', 'es', 'fr', 'pt']);
const DICTIONARIES = { en, es, fr, pt };

/**
 * @param {unknown} value
 * @returns {boolean} True for a supported language code.
 */
const isSupportedLanguage = (value) => SUPPORTED_LANGUAGES.includes(value);

const fill = (text, vars) => text.replace(/\{(\w+)\}/g, (match, name) => (name in vars ? String(vars[name]) : match));

// A translation can mark the words that name a place in the app: [Templates page](place:templates).
// Views turn them into links with placeText() (utils/places.js); everywhere else they are plain words.
const PLACE_MARK = /\[([^\]]+)\]\(place:([a-z][a-z-]*)\)/g;

/**
 * Translates a key into pieces: plain text, and the words that name a place with that place's id.
 * Marks are read before {placeholders} are filled, so a value (a guest's name) can never make a link.
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, string|number>} [vars]
 * @returns {Array<{ text: string, place?: string }>}
 */
const translateParts = (lang, key, vars = {}) => {
    const template = DICTIONARIES[lang]?.[key] ?? DICTIONARIES[DEFAULT_LANGUAGE][key] ?? key;
    const parts = [];
    let last = 0;
    for (const match of template.matchAll(PLACE_MARK)) {
        if (match.index > last) parts.push({ text: fill(template.slice(last, match.index), vars) });
        parts.push({ text: fill(match[1], vars), place: match[2] });
        last = match.index + match[0].length;
    }
    if (last < template.length || parts.length === 0) parts.push({ text: fill(template.slice(last), vars) });
    return parts;
};

/**
 * Translates a key. Falls back to English, then to the key itself (so a missing string is
 * visible in the page rather than blank). Place marks become their plain words.
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, string|number>} [vars]
 * @returns {string}
 */
const translate = (lang, key, vars = {}) =>
    translateParts(lang, key, vars)
        .map((part) => part.text)
        .join('');

/**
 * Picks a language from an Accept-Language header, e.g. "es-MX,es;q=0.9,en;q=0.8" -> "es".
 * @param {string|undefined} header
 * @returns {string}
 */
const languageFromHeader = (header) => {
    const preferred = String(header ?? '')
        .split(',')
        .map((part) => part.trim().slice(0, 2).toLowerCase())
        .find(isSupportedLanguage);
    return preferred ?? DEFAULT_LANGUAGE;
};

export {
    DEFAULT_LANGUAGE,
    SUPPORTED_LANGUAGES,
    DICTIONARIES,
    PLACE_MARK,
    isSupportedLanguage,
    translate,
    translateParts,
    languageFromHeader
};
