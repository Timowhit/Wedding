import express from 'express';
import { GUEST_IMPORT_TEXT_MAX } from './validators/guest-import.js';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import helmet from 'helmet';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import router from './routes/index.js';
import { logActivity } from './middleware/activity.js';
import { handleError } from './middleware/errors.js';
import { pool } from './models/db.js';
import { refreshSessionUser, setCurrentUser } from './middleware/auth.js';
import { exposePlanAccess } from './middleware/billing.js';
import { csrfProtection } from './middleware/csrf.js';
import { setLanguage } from './middleware/i18n.js';
import { configureGoogle } from './services/google.js';
import { UNSPLASH_IMAGE_HOSTS, isUnsplashConfigured } from './services/unsplash.js';
import { ARTWORK_HOSTS as SPOTIFY_ARTWORK_HOSTS } from './services/spotify.js';
import { resolveTheme } from './themes.js';
import { buildNav, navContext, navShortcuts } from './utils/nav.js';
import { resolveNavIcon } from './utils/nav-icons.js';
import { takeCelebration } from './utils/celebrate.js';
import { assetUrl } from './utils/assets.js';
import { appUrl as requestAppUrl } from './utils/app-url.js';
import { findTaskBadge } from './models/checklist.js';
import { takeFlash } from './utils/flash.js';
import { emphasize, fieldState, mailtoHref } from './utils/view-helpers.js';
import { appTimeZone } from './utils/today.js';
import { SUPPORTED_LANGUAGES } from './i18n/index.js';
import { isLocalPath } from './utils/session.js';
import { readText } from './validators/common.js';

// The one page other sites may frame: a planner's inquiry form for their own website (CLD-026).
const FRAMEABLE_PATH = /^\/inquire\/[^/]+\/embed$/;

const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000; // a login lasts 8 hours of inactivity
const BODY_LIMIT = '20kb'; // the largest ordinary form (vendor notes) is far below this
// Library forms hold long text: a 10,000-character message or a 30-question builder, and accented
// text is up to 9 bytes per character once form-encoded.
const LIBRARY_BODY_LIMIT = '256kb';
// Stripe events are a few kilobytes; this leaves room for large invoices and line items.
const WEBHOOK_BODY_LIMIT = '256kb';
const STRIPE_WEBHOOK_PATH = '/billing/webhook';
// Events from planners' connected accounts (CLD-033 online invoice payments).
const CONNECT_WEBHOOK_PATH = '/billing/connect-webhook';
const LIBRARY_PATHS = /^\/(library|questionnaires)(\/|$)/;
// A pasted guest list: up to GUEST_IMPORT_TEXT_MAX characters, each up to 9 bytes once form-encoded.
const GUEST_IMPORT_PATHS = /^\/guests\/import(\/confirm)?$/;
const GUEST_IMPORT_BODY_LIMIT = GUEST_IMPORT_TEXT_MAX * 9;
// The template editor sends every task at once: up to MAX_TEMPLATE_ITEMS rows of a few fields each,
// more fields than the parser's default of 1,000 allows.
const TEMPLATE_EDIT_PATHS = /^\/templates\/(new|[^/]+\/edit)$/;
const TEMPLATE_BODY_LIMIT = '1mb';
const TEMPLATE_FIELD_LIMIT = 2000;
const rootDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Checks required configuration and stops startup with a clear message when it is missing.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{isProduction: boolean, appUrl: string}}
 */
const readConfig = (env) => {
    const isProduction = (env.NODE_ENV?.toLowerCase() || 'production') === 'production';
    if (!env.DB_URL) throw new Error('DB_URL is not set. Add it to your environment (.env in development).');
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) {
        throw new Error('SESSION_SECRET must be set to a random string of at least 32 characters.');
    }
    if (isProduction && !env.APP_URL) {
        throw new Error('APP_URL must be set in production (it is used for invite links and Google sign-in).');
    }
    return { isProduction, appUrl: env.APP_URL || `http://localhost:${env.PORT || 3000}` };
};

/**
 * Builds the Express app (without listening), so tests can start it on any port.
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {import('express').Express}
 */
const createApp = (env = process.env) => {
    const { isProduction, appUrl } = readConfig(env);
    const app = express();

    // Render (and most hosts) terminate HTTPS at a proxy. Without this, Express thinks the request
    // is insecure, express-session refuses to set the `secure` cookie, and rate limits see one IP.
    if (isProduction) app.set('trust proxy', 1);
    app.disable('x-powered-by');

    // Security headers first, so every response gets them (static files included). The CSP only
    // allows this site's own scripts and styles: views must not use inline <script>, inline event
    // handlers or style="" attributes. Third-party hosts are limited to what the features need.
    app.use(
        helmet({
            contentSecurityPolicy: {
                directives: {
                    'img-src': [
                        "'self'",
                        'data:',
                        ...SPOTIFY_ARTWORK_HOSTS.map((h) => `https://${h}`),
                        ...UNSPLASH_IMAGE_HOSTS.map((h) => `https://${h}`)
                    ],
                    'style-src': ["'self'", 'https://fonts.googleapis.com'],
                    'font-src': ["'self'", 'https://fonts.gstatic.com'],
                    // Spotify's iFrame API (the DJ page plays a section in order): its embed path only,
                    // so nothing else served from open.spotify.com can run here.
                    'script-src': ["'self'", 'https://open.spotify.com/embed/'],
                    'frame-src': ['https://open.spotify.com'],
                    'form-action': ["'self'", 'https://accounts.google.com'],
                    // Only the embeddable inquiry form may sit in another site's page (CLD-026,
                    // owner decision 2026-12-20); every other page keeps to this site.
                    'frame-ancestors': [(req) => (FRAMEABLE_PATH.test(req.path) ? '*' : "'self'")],
                    'upgrade-insecure-requests': isProduction ? [] : null
                }
            }
        })
    );

    // Helmet's X-Frame-Options (SAMEORIGIN) would override frame-ancestors in older browsers.
    app.use((req, res, next) => {
        if (FRAMEABLE_PATH.test(req.path)) res.removeHeader('X-Frame-Options');
        next();
    });

    app.set('view engine', 'ejs');
    app.set('views', path.join(rootDir, 'src/views'));

    app.use(express.static(path.join(rootDir, 'public'), { maxAge: isProduction ? '1d' : 0 }));
    app.get('/favicon.ico', (req, res) => res.status(204).end()); // keeps favicon requests from consuming the flash
    // HTML form bodies only; the library's long-text forms get a larger limit.
    const formParser = express.urlencoded({ extended: false, limit: BODY_LIMIT });
    const libraryFormParser = express.urlencoded({ extended: false, limit: LIBRARY_BODY_LIMIT });
    const guestImportParser = express.urlencoded({ extended: false, limit: GUEST_IMPORT_BODY_LIMIT });
    const templateParser = express.urlencoded({
        extended: false,
        limit: TEMPLATE_BODY_LIMIT,
        parameterLimit: TEMPLATE_FIELD_LIMIT
    });
    // Stripe signs the exact bytes it sends, so its webhook gets the raw body.
    const webhookParser = express.raw({ type: () => true, limit: WEBHOOK_BODY_LIMIT });
    app.use((req, res, next) => {
        if (req.path === STRIPE_WEBHOOK_PATH || req.path === CONNECT_WEBHOOK_PATH) return webhookParser(req, res, next);
        if (GUEST_IMPORT_PATHS.test(req.path)) return guestImportParser(req, res, next);
        if (TEMPLATE_EDIT_PATHS.test(req.path)) return templateParser(req, res, next);
        return (LIBRARY_PATHS.test(req.path) ? libraryFormParser : formParser)(req, res, next);
    });

    // Only the session id lives in the cookie; the data stays in the `session` table
    // (migration 007). The default in-memory store leaks memory and loses logins on restart.
    const PgSessionStore = connectPgSimple(session);
    app.use(
        session({
            name: 'fp.sid',
            store: new PgSessionStore({ pool, tableName: 'session' }),
            secret: env.SESSION_SECRET,
            resave: false, // don't re-save sessions that didn't change
            saveUninitialized: false, // no session (or cookie) until something is stored
            rolling: true, // each request extends the login, so it expires after inactivity
            cookie: { httpOnly: true, sameSite: 'lax', secure: isProduction, maxAge: SESSION_MAX_AGE_MS }
        })
    );

    configureGoogle(appUrl);

    // Order matters: refresh the user (may set a flash) -> pick the language -> expose locals -> CSRF.
    app.use(refreshSessionUser);
    app.use(setLanguage);
    app.use((req, res, next) => {
        res.locals.currentPath = req.path;
        // A page shown again after a failed POST may sit at a POST-only address; its forms (menu,
        // language, return-to fields) go back to the page the person came from instead (CLD-037).
        const posted = req.method === 'GET' ? '' : readText(req.body?.return_to);
        res.locals.currentUrl = isLocalPath(posted) ? posted : req.originalUrl;
        // The offline worker's background saves (X-FP-Background) must not use up a notice.
        res.locals.asset = assetUrl;
        res.locals.flash = req.get('x-fp-background') ? null : takeFlash(req);
        res.locals.languages = SUPPORTED_LANGUAGES;
        res.locals.errors = [];
        res.locals.emphasize = emphasize;
        res.locals.fieldState = fieldState;
        res.locals.mailtoHref = mailtoHref;
        // Optional features without API keys are left out of the navigation and dashboard.
        res.locals.features = { inspiration: isUnsplashConfigured() };
        // A function, because the wedding is only loaded later by the route's own middleware.
        res.locals.currentTheme = () => resolveTheme({ user: res.locals.user });
        // The main menu, arranged by the person's own choices (Settings > Menu); a function for the same reason.
        res.locals.navIcon = resolveNavIcon;
        res.locals.mainNav = () =>
            buildNav({ prefs: res.locals.user?.navPrefs, context: navContext(res.locals), currentPath: req.path });
        res.locals.navShortcuts = () =>
            navShortcuts({
                prefs: res.locals.user?.navPrefs,
                context: navContext(res.locals),
                groupName: (group) => group.label ?? res.locals.t(group.key)
            });
        // Offline copies of pages show when they were saved (see public/sw.js).
        res.locals.renderedAt = new Date().toISOString();
        // ...and say that time in the zone the server writes every other time in (CLD-047): the app's
        // zone here, replaced by the wedding's own zone once a wedding page loads it (CLD-082).
        res.locals.timeZone = appTimeZone();
        // Link previews need absolute addresses (APP_URL in production); the path only, never a query or token.
        res.locals.siteUrl = requestAppUrl(req);
        res.locals.pageUrl = `${res.locals.siteUrl}${req.path}`;
        // Every rendered page names its wedding ("none" when signed out or without one). The
        // service worker drops its saved pages when this changes, so an offline copy never
        // outlives a wedding switch, a sign-in as someone else or an expired session.
        // Pages also get the header's checklist badge and any celebration, loaded only here, so
        // redirects, JSON and stylesheets never pay for them.
        const render = res.render.bind(res);
        res.render = (view, options, callback) => {
            // Public pages (a wedding's website) say nothing, so a signed-in visitor's offline copies stay.
            if (!res.headersSent && !res.locals.publicPage) res.set('X-FP-Wedding', res.locals.wedding?.id ?? 'none');
            const weddingId = res.locals.wedding?.id;
            // Error pages skip both, so a failing database can't turn one error into a loop.
            // Vendors see no tasks, so their pages get neither.
            if (!weddingId || view.startsWith('errors/') || res.locals.wedding.role === 'vendor')
                return render(view, options, callback);
            res.locals.celebration = takeCelebration(req, weddingId);
            findTaskBadge(weddingId)
                .then((badge) => {
                    res.locals.taskBadge = badge;
                    render(view, options, callback);
                })
                .catch((error) => req.next(error));
        };
        next();
    });
    app.use(setCurrentUser);
    app.use(exposePlanAccess);
    app.use(csrfProtection);
    app.use(logActivity);

    app.use(router);

    // 404: runs only if no route matched (or a controller called next() for an unknown id).
    app.use((req, res) => {
        res.status(404).render('errors/404', { title: req.t('errors.notFoundTitle') });
    });

    // Error handler: must be last, with four parameters. Details go to the log, never to the page.
    app.use(handleError);

    return app;
};

export { createApp, readConfig };
