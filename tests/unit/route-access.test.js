import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import router from '../../src/routes/index.js';

// Routes that answer without a signed-in session. Each one is reviewed: it is a sign-in step, a
// public page, or proven by its own token, key, slug or signature (see
// docs/architecture/authorization-and-tenancy.md "Public links"). A new route that skips
// requireLogin fails here until it is added with a reason.
const PUBLIC_ROUTES = new Set([
    // Signing in and up (redirectIfSignedUp / redirectIfLoggedIn; POSTs are rate-limited).
    'GET /login',
    'POST /login',
    'GET /start',
    'GET /register',
    'POST /register',
    'GET /try',
    'POST /try',
    'GET /auth/google',
    'GET /auth/google/callback',
    'POST /logout',
    'POST /language',
    // Public pages.
    'GET /',
    'GET /robots.txt',
    'GET /sitemap.xml',
    'GET /terms',
    'GET /privacy',
    'GET /offline',
    'GET /css/custom/:key.css',
    // Proven by a token, key, slug or signature in the link or request.
    'GET /invite/:token',
    'GET /rsvp/:token',
    'POST /rsvp/:token',
    'GET /w/:slug',
    'GET /inquire/:key',
    'POST /inquire/:key',
    'GET /inquire/:key/embed',
    'POST /inquire/:key/embed',
    'GET /calendar/feed/:token.ics',
    'GET /reminders/unsubscribe',
    'POST /reminders/unsubscribe',
    'POST /billing/webhook',
    'POST /billing/connect-webhook'
]);

const routes = router.stack
    .filter((layer) => layer.route)
    .flatMap((layer) =>
        Object.keys(layer.route.methods).map((method) => ({
            key: `${method.toUpperCase()} ${layer.route.path}`,
            names: layer.route.stack.map((handler) => handler.name)
        }))
    );
const signedIn = (route) => route.names.includes('requireLogin');

describe('route access', () => {
    it('every route requires sign-in unless it is a reviewed public route', () => {
        const unreviewed = routes.filter((route) => !signedIn(route) && !PUBLIC_ROUTES.has(route.key));
        assert.deepEqual(
            unreviewed.map((route) => route.key),
            [],
            'add requireLogin (through a route chain), or review the route and list it in PUBLIC_ROUTES'
        );
    });

    it('the public list has no stale entries', () => {
        const publicNow = new Set(routes.filter((route) => !signedIn(route)).map((route) => route.key));
        assert.deepEqual(
            [...PUBLIC_ROUTES].filter((key) => !publicNow.has(key)),
            [],
            'remove routes from PUBLIC_ROUTES once they require sign-in or no longer exist'
        );
    });

    it('every route that loads a wedding refuses vendors or is a team route checked by vendor-role.test.js', () => {
        // The detailed list of vendor routes is in tests/integration/vendor-role.test.js; this
        // only checks, without a database, that wedding routes are built from the route chains.
        const loadsWedding = routes.filter((route) => route.names.includes('loadActiveWedding'));
        assert.ok(loadsWedding.length > 0);
        for (const route of loadsWedding) {
            assert.ok(signedIn(route), `${route.key} loads a wedding without requireLogin first`);
            assert.ok(
                route.names.indexOf('requireLogin') < route.names.indexOf('loadActiveWedding'),
                `${route.key}: requireLogin must run before loadActiveWedding`
            );
        }
    });
});
