import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { unsubscribeToken } from '../../src/utils/unsubscribe.js';

/** Pages a visitor reaches without signing in, and whether search engines should list them. */
const PAGES = [
    { path: '/', indexed: true },
    { path: '/privacy', indexed: true },
    { path: '/terms', indexed: true },
    { path: '/start', indexed: false },
    { path: '/try', indexed: false },
    { path: '/login', indexed: false },
    { path: '/register?as=couple', indexed: false },
    { path: '/register?as=planner', indexed: false }
];
const LEGAL_ENV = {
    LEGAL_BUSINESS_NAME: 'Forever Planner LLC',
    LEGAL_CONTACT_EMAIL: 'hello@forever.test',
    LEGAL_JURISDICTION: 'Oregon, USA'
};
const DESCRIPTION_MIN = 70;
const DESCRIPTION_MAX = 160;

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#34;': '"', '&#39;': "'", '&quot;': '"' };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|#34|#39);/g, (entity) => ENTITIES[entity]);

describe('search engines: descriptions, noindex, robots.txt and the sitemap', { skip: skipWithoutDb }, () => {
    let app;
    let visitor;

    before(async () => {
        Object.assign(process.env, LEGAL_ENV);
        app = await startTestApp();
        visitor = new TestClient(app.baseUrl);
    });
    after(() => {
        for (const name of Object.keys(LEGAL_ENV)) delete process.env[name];
        return app?.close();
    });

    it('every public page has its own description of a useful length, in the HTML itself', async () => {
        const seen = new Map();
        for (const { path } of PAGES) {
            const html = (await visitor.get(path)).body;
            const match = html.match(/<meta name="description" content="([^"]*)">/);
            assert.ok(match, `${path} has a description`);
            const text = decode(match[1]);
            assert.ok(
                text.length >= DESCRIPTION_MIN && text.length <= DESCRIPTION_MAX,
                `${path}: ${text.length} characters`
            );
            assert.ok(!seen.has(text), `${path} repeats the description of ${seen.get(text)}`);
            seen.set(text, path);
        }
    });

    it('sign-in, sign-up and the start and trial steps are kept out of search results; the rest is not', async () => {
        for (const { path, indexed } of PAGES) {
            const html = (await visitor.get(path)).body;
            const noindex = /<meta name="robots" content="noindex, follow">/.test(html);
            assert.equal(noindex, !indexed, path);
            assert.doesNotMatch(html, /rel="canonical"/, `${path}: noindex alone, no canonical`);
        }
    });

    it('robots.txt allows crawling, blocks only addresses never meant to be fetched, and names the sitemap', async () => {
        const response = await visitor.get('/robots.txt');
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /^text\/plain/);
        assert.match(response.body, /^User-agent: \*$/m);
        const disallowed = [...response.body.matchAll(/^Disallow: (.*)$/gm)].map((match) => match[1]);
        // Pages with their own noindex (calendar feeds, unsubscribe links, sign-in, RSVP...) must
        // stay fetchable, or crawlers never see it: only the webhook, which no page links to, is listed.
        assert.deepEqual(disallowed, ['/billing/webhook']);
        assert.match(response.body, /^Sitemap: http:\/\/planner\.test\/sitemap\.xml$/m);
    });

    it("the sitemap lists only the pages meant for search results, at the site's own address", async () => {
        const response = await visitor.get('/sitemap.xml');
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /^application\/xml/);
        assert.match(response.body, /^<\?xml version="1.0" encoding="UTF-8"\?>/);
        assert.match(response.body, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
        const urls = [...response.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
        assert.deepEqual(
            urls,
            PAGES.filter((page) => page.indexed).map((page) => `http://planner.test${page.path}`)
        );
    });

    it('unsubscribe links, invitations and the offline page are kept out of search results', async () => {
        const ana = await registeredClient(app.baseUrl, 'Ana', 'ana-seo@example.com');
        const { rows } = await app.pool.query(`SELECT id FROM users WHERE email = 'ana-seo@example.com';`);
        const userId = rows[0].id;
        const unsubscribe = await visitor.get(`/reminders/unsubscribe?u=${userId}&t=${unsubscribeToken(userId)}`);
        assert.equal(unsubscribe.status, 200);
        assert.match(unsubscribe.headers.get('x-robots-tag') ?? '', /noindex/);
        assert.equal(unsubscribe.headers.get('cache-control'), 'private, no-store', 'never kept in a shared cache');

        await ana.post('/settings/invites', { email: '', role: 'viewer' });
        const token = (await ana.get('/settings')).body.match(/\/invite\/([0-9a-f-]{36})/)?.[1];
        assert.ok(token, 'an invitation link');
        const invite = await visitor.get(`/invite/${token}`);
        assert.equal(invite.status, 200);
        assert.match(invite.headers.get('x-robots-tag') ?? '', /noindex/);
        assert.equal(invite.headers.get('cache-control'), 'private, no-store', 'signed out too');

        assert.match((await visitor.get('/offline')).body, /<meta name="robots" content="noindex, follow">/);
    });

    it('draft legal pages (business details not set) are noindex and left out of the sitemap', async () => {
        const saved = { ...process.env };
        delete process.env.LEGAL_BUSINESS_NAME;
        try {
            for (const path of ['/terms', '/privacy']) {
                assert.match((await visitor.get(path)).body, /<meta name="robots" content="noindex, follow">/, path);
            }
            const urls = [...(await visitor.get('/sitemap.xml')).body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
                (match) => match[1]
            );
            assert.deepEqual(urls, ['http://planner.test/']);
        } finally {
            process.env.LEGAL_BUSINESS_NAME = saved.LEGAL_BUSINESS_NAME;
        }
    });
});
