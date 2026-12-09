import { randomUUID } from 'node:crypto';
import { emphasize, placeText } from '../utils/view-helpers.js';
import { assetUrl } from '../utils/assets.js';
import { resolveTheme } from '../themes.js';
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, translate } from '../i18n/index.js';

const HTTP_PAYLOAD_TOO_LARGE = 413;
const HTTP_SERVER_ERROR = 500;

/**
 * The parts of a request error that are safe to log. Whole error objects are never logged: a
 * PostgreSQL error's `detail` quotes row values (for example "Key (email)=(guest@example.com)
 * already exists."), and the request path can hold a private RSVP or invite token, so only the
 * matched route pattern is kept.
 * @param {unknown} err
 * @param {import('express').Request} req
 * @param {string} [requestId]
 * @returns {{requestId: string, method: string, route: string, code: string, message: string, stack: string}}
 */
const errorLogEntry = (err, req, requestId = randomUUID()) => {
    const route = req.route?.path ? `${req.baseUrl ?? ''}${req.route.path}` : '(no route)';
    const message = err instanceof Error ? err.message : String(err);
    return {
        requestId,
        method: req.method,
        route,
        code: String(err?.code ?? err?.type ?? err?.name ?? 'unknown'),
        message,
        stack: (err instanceof Error && err.stack) || message
    };
};

/**
 * Writes one request error to the log as a single entry built by errorLogEntry.
 * @param {unknown} err
 * @param {import('express').Request} req
 * @returns {string} The request ID written to the log.
 */
const logRequestError = (err, req) => {
    const entry = errorLogEntry(err, req);
    console.error(
        `Request ${entry.requestId} failed: ${entry.method} ${entry.route} (code ${entry.code})\n${entry.stack}`
    );
    return entry.requestId;
};

/**
 * Express error handler: must be registered last, with four parameters. Details go to the log,
 * never to the page.
 * @param {unknown} err
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 * @returns {void}
 */
const handleError = (err, req, res, next) => {
    logRequestError(err, req);
    if (res.headersSent) return next(err);
    const status = err?.type === 'entity.too.large' ? HTTP_PAYLOAD_TOO_LARGE : HTTP_SERVER_ERROR;
    // The failure may have happened before the language middleware ran (e.g. the session store).
    if (!res.locals.t) {
        res.locals.t = (key, vars) => translate(DEFAULT_LANGUAGE, key, vars);
        res.locals.lang = DEFAULT_LANGUAGE;
        res.locals.languages = SUPPORTED_LANGUAGES;
        res.locals.currentUrl = '/';
        res.locals.currentPath = req.path;
        res.locals.csrfToken = () => '';
        res.locals.emphasize = emphasize;
        res.locals.placeText = (key, vars) => placeText(DEFAULT_LANGUAGE, key, vars, {});
        res.locals.features = { inspiration: false };
        res.locals.currentTheme = () => resolveTheme({});
        res.locals.asset = assetUrl;
    }
    res.status(status).render('errors/500', { title: res.locals.t('errors.serverErrorTitle'), status });
};

export { errorLogEntry, logRequestError, handleError };
