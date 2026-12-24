import { isSupportedLanguage, languageFromHeader, translate } from '../i18n/index.js';
import { placeText } from '../utils/view-helpers.js';
import {
    formatCurrency,
    formatNumber,
    formatPercent,
    formatDate,
    formatMonth,
    formatShortDate,
    formatTime,
    toIsoDate
} from '../utils/format.js';

/**
 * Chooses the page language and exposes translation/format helpers to every view:
 * `lang`, `t(key, vars)`, `placeText(key, vars)` (safe HTML: a translation's marked places as
 * links, see utils/places.js), `formatCurrency(amount, currency?)`, `formatDate(date)`, `formatMonth('YYYY-MM')`,
 * `formatDuration(minutes)`, `toIsoDate(date)`.
 *
 * Order: the logged-in user's saved language, then the visitor's choice for this session,
 * then the browser's Accept-Language header. Mount after the session and refreshSessionUser.
 * @type {import('express').RequestHandler}
 */
const setLanguage = (req, res, next) => {
    const candidates = [req.session.user?.language, req.session.language];
    const lang = candidates.find(isSupportedLanguage) ?? languageFromHeader(req.get('accept-language'));

    req.lang = lang;
    req.t = (key, vars) => translate(lang, key, vars);
    res.locals.lang = lang;
    res.locals.t = req.t;
    // Read at render time, so the signed-in person decides which places become links.
    res.locals.placeText = (key, vars) => placeText(lang, key, vars, res.locals);
    res.locals.formatCurrency = (amount, currency) => formatCurrency(amount, lang, currency);
    res.locals.formatNumber = (value) => formatNumber(value, lang);
    res.locals.formatPercent = (value) => formatPercent(value, lang);
    res.locals.formatDate = (value) => formatDate(value, lang);
    res.locals.formatShortDate = (value) => formatShortDate(value, lang);
    res.locals.formatTime = (value) => formatTime(value, lang);
    res.locals.formatMonth = (month) => formatMonth(month, lang);
    // Minutes as "3h 45m".
    res.locals.formatDuration = (minutes) =>
        req.t('time.duration', { hours: Math.floor(minutes / 60), minutes: String(minutes % 60).padStart(2, '0') });
    res.locals.toIsoDate = toIsoDate;
    next();
};

export { setLanguage };
