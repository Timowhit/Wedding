import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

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
const DESCRIPTION_MIN = 70;
const DESCRIPTION_MAX = 160;

const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&#34;': '"', '&#39;': "'", '&quot;': '"' };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|#34|#39);/g, (entity) => ENTITIES[entity]);

describe('search engines: descriptions, noindex, robots.txt and the sitemap', { skip: skipWithoutDb }, () => {
    let app;
    let visitor;

    before(async () => {
        app = await startTestApp();
        visitor = new TestClient(app.baseUrl);
    });
    after(() => app?.close());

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
        assert.match(response.body, /^Disallow: \/billing\/webhook$/m);
        assert.match(response.body, /^Disallow: \/calendar\/feed\/$/m);
        assert.match(response.body, /^Disallow: \/reminders\/unsubscribe$/m);
        // Pages with their own noindex must stay fetchable, or crawlers never see it.
        assert.doesNotMatch(response.body, /Disallow: \/(login|register|start|try|w\/|rsvp|inquire)/);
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
});
