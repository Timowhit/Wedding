/**
 * Small helpers exposed to every view (registered in app.js). They return HTML strings, so
 * they escape everything they output and are the only things views print with <%- %>.
 */

import { translateParts } from '../i18n/index.js';
import { PLACES } from './places.js';

const escapeHtml = (value) =>
    String(value ?? '')
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');

/**
 * Escapes text, then turns *word* into <em>word</em> (used for the decorative page headings).
 * @param {string} text - A translation string.
 * @returns {string} Safe HTML.
 */
const emphasize = (text) => escapeHtml(text).replace(/\*([^*]+)\*/g, '<em>$1</em>');

/**
 * Accessibility attributes for an input: aria-invalid when its field has an error, and an
 * aria-describedby that points at the form's error summary and/or the field's own hint.
 * @param {Array<{field: string}>} errors
 * @param {string} field
 * @param {string} [errorsId] - id of the form's error summary.
 * @param {string} [hintId] - id of a hint that always describes the field.
 * @returns {string} Safe HTML attributes, or ''.
 */
const fieldState = (errors, field, errorsId = 'form-errors', hintId = '') => {
    const invalid = Boolean(errors?.some((error) => error.field === field));
    const describedBy = [hintId, invalid ? errorsId : ''].filter(Boolean).join(' ');
    return [invalid ? 'aria-invalid="true"' : '', describedBy ? `aria-describedby="${escapeHtml(describedBy)}"` : '']
        .filter(Boolean)
        .join(' ');
};

/**
 * Translates a key into safe HTML, with each marked place as a link when the signed-in person
 * can open it, and as plain words otherwise (signed out, or a page their account doesn't have).
 * @param {string} lang
 * @param {string} key
 * @param {Record<string, string|number>|undefined} vars
 * @param {Record<string, unknown>} locals - The response's locals (`user`).
 * @returns {string} Safe HTML.
 */
const placeText = (lang, key, vars, locals) =>
    translateParts(lang, key, vars)
        .map(({ text, place }) => {
            const target = place && PLACES[place];
            if (!target || !target.can(locals)) return escapeHtml(text);
            return `<a href="${escapeHtml(target.href)}">${escapeHtml(text)}</a>`;
        })
        .join('');

/** Characters with a meaning in a mailto: URL after the address: ? starts headers, & joins them, # a fragment, % an escape. */
const MAILTO_SPECIAL = /[%?&#]/g;

/**
 * A mailto: link for one address. Its special characters are percent-encoded, so a stored
 * address such as "a@b.co?bcc=x@y.z" opens a message to that one address, never with added
 * recipients or text. Print it with <%= %>, which escapes it for the attribute.
 * @param {string} email
 * @returns {string}
 */
const mailtoHref = (email) =>
    `mailto:${String(email).replace(MAILTO_SPECIAL, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;

export { escapeHtml, emphasize, fieldState, mailtoHref, placeText };
