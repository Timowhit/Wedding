/**
 * Display formatting used by the views (exposed through res.locals in middleware/i18n.js).
 */

const LOCALES = { en: 'en-US', es: 'es-ES', fr: 'fr-FR', pt: 'pt-BR' };

/**
 * @param {number|string|null} amount - NUMERIC columns arrive from pg as strings.
 * @param {string} lang
 * @param {string} [currency] - ISO 4217 code; an invoice's own currency (CLD-035), otherwise US dollars.
 * @returns {string} e.g. "$1,250.00", or "€1,250.00" for EUR in English
 */
const formatCurrency = (amount, lang, currency = 'USD') =>
    new Intl.NumberFormat(LOCALES[lang] ?? LOCALES.en, { style: 'currency', currency: currency || 'USD' }).format(
        Number(amount ?? 0)
    );

/**
 * A whole count in the person's language, always grouped ("1,200", "1.200", "1 200").
 * @param {number} value
 * @param {string} lang
 * @returns {string}
 */
const formatNumber = (value, lang) =>
    new Intl.NumberFormat(LOCALES[lang] ?? LOCALES.en, { useGrouping: 'always', maximumFractionDigits: 0 }).format(
        Number(value ?? 0)
    );

// Rates are kept to three decimals (8.875%), so a percentage shows up to that many.
const PERCENT_DIGITS = 3;

/**
 * A percentage figure (without the % sign) in the person's language, up to three decimals and
 * without trailing zeros: 10, 12.5 or 8.875 ("12,5" in French).
 * @param {number|string} value
 * @param {string} lang
 * @returns {string}
 */
const formatPercent = (value, lang) =>
    new Intl.NumberFormat(LOCALES[lang] ?? LOCALES.en, { maximumFractionDigits: PERCENT_DIGITS }).format(
        Number(value ?? 0)
    );

/**
 * Formats a DATE column. pg returns DATE as a JS Date at local midnight; to avoid timezone
 * shifts the date is rebuilt from its local parts and formatted in UTC.
 * @param {Date|string|null} value
 * @param {string} lang
 * @returns {string} e.g. "Saturday, June 13, 2026", or '' when there is no date.
 */
const formatDate = (value, lang) => {
    const iso = toIsoDate(value);
    if (!iso) return '';
    return new Intl.DateTimeFormat(LOCALES[lang] ?? LOCALES.en, {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        timeZone: 'UTC'
    }).format(new Date(`${iso}T00:00:00Z`));
};

/**
 * A compact date for tight spaces such as the header ("Jun 13, 2026", "13 jun 2026").
 * @param {Date|string|null} value
 * @param {string} lang
 * @returns {string} '' when there is no date.
 */
const formatShortDate = (value, lang) => {
    const iso = toIsoDate(value);
    if (!iso) return '';
    return new Intl.DateTimeFormat(LOCALES[lang] ?? LOCALES.en, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC'
    })
        .format(new Date(`${iso}T00:00:00Z`))
        .replace('.', '');
};

/**
 * Converts a DATE column value to "YYYY-MM-DD" (for <input type="date"> and comparisons).
 * @param {Date|string|null} value
 * @returns {string} '' when there is no date.
 */
const toIsoDate = (value) => {
    if (!value) return '';
    if (typeof value === 'string') return value.slice(0, 10);
    const pad = (n) => String(n).padStart(2, '0');
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
};

/**
 * Whole days from today until a date. Negative once the date has passed.
 * @param {Date|string|null} value
 * @param {Date|string} [today] - A Date (its local calendar day), or "YYYY-MM-DD" such as
 *   weddingToday(), which is what pages pass so the count follows the wedding's zone.
 * @returns {number|null}
 */
const daysUntil = (value, today = new Date()) => {
    const iso = toIsoDate(value);
    if (!iso) return null;
    const utcDay = (dayIso) => Date.UTC(...dayIso.split('-').map((part, i) => Number(part) - (i === 1 ? 1 : 0)));
    const target = utcDay(iso);
    const now =
        typeof today === 'string' ? utcDay(today) : Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    return Math.round((target - now) / 86_400_000);
};

/**
 * Formats a "HH:MM" time of day for the page language, e.g. "3:00 PM" in English, "15:00" in Spanish.
 * @param {string|null} value
 * @param {string} lang
 * @returns {string} '' when there is no time.
 */
const formatTime = (value, lang) => {
    if (!value) return '';
    const [hours, minutes] = value.split(':').map(Number);
    return new Intl.DateTimeFormat(LOCALES[lang] ?? LOCALES.en, {
        hour: 'numeric',
        minute: '2-digit',
        timeZone: 'UTC'
    }).format(new Date(Date.UTC(2000, 0, 1, hours, minutes)));
};

/**
 * A month written as YYYY-MM, as words ("December 2026", "diciembre de 2026").
 * @param {string} month
 * @param {string} lang
 * @returns {string}
 */
const formatMonth = (month, lang) =>
    new Intl.DateTimeFormat(LOCALES[lang] ?? LOCALES.en, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(
        new Date(`${month}-01T00:00:00Z`)
    );

export {
    formatCurrency,
    formatNumber,
    formatPercent,
    formatDate,
    formatShortDate,
    formatMonth,
    formatTime,
    toIsoDate,
    daysUntil
};
