import { appUrl } from '../utils/app-url.js';
import { escapeHtml } from '../utils/view-helpers.js';

/** The public pages meant for search results (the sitemap). Sign-in and sign-up steps are noindex. */
const INDEXED_PATHS = ['/', '/privacy', '/terms'];

/**
 * Addresses crawlers have no reason to fetch at all: a webhook, signed unsubscribe links and private
 * calendar feeds. Pages that must stay out of results (sign-in, wedding websites, RSVP links) are
 * not listed: they carry noindex instead, which a crawler can only read if it may fetch them.
 */
const DISALLOWED_PATHS = ['/billing/webhook', '/calendar/feed/', '/reminders/unsubscribe'];

/** GET /robots.txt */
const showRobots = (req, res) => {
    const lines = [
        'User-agent: *',
        ...DISALLOWED_PATHS.map((path) => `Disallow: ${path}`),
        '',
        `Sitemap: ${appUrl(req)}/sitemap.xml`,
        ''
    ];
    res.type('text/plain').send(lines.join('\n'));
};

/** GET /sitemap.xml: the indexed pages at the site's own address (APP_URL in production). */
const showSitemap = (req, res) => {
    // Escaped: without APP_URL (development) the address comes from the request's Host header.
    const base = escapeHtml(appUrl(req));
    const urls = INDEXED_PATHS.map((path) => `    <url><loc>${base}${path}</loc></url>`);
    res.type('application/xml').send(
        [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
            ...urls,
            '</urlset>',
            ''
        ].join('\n')
    );
};

export { INDEXED_PATHS, showRobots, showSitemap };
