import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { skipWithoutDb, startTestApp } from '../helpers/app.js';
import { runSmoke, smokeProblem } from '../../src/utils/smoke.js';

const headers = (values) => ({ get: (name) => values[name.toLowerCase()] ?? null });

describe('post-deploy smoke test (CLD-078)', () => {
    it('passes a 200 with a CSP header; a redirect, an error or a missing header fails', () => {
        const csp = { 'content-security-policy': "default-src 'self'" };
        assert.equal(smokeProblem('/', { status: 200, headers: headers(csp) }), null);
        assert.equal(smokeProblem('/', { status: 302, headers: headers(csp) }), '/ answered 302, not 200');
        assert.equal(smokeProblem('/login', { status: 500, headers: headers(csp) }), '/login answered 500, not 200');
        assert.equal(
            smokeProblem('/robots.txt', { status: 200, headers: headers({}) }),
            '/robots.txt has no Content-Security-Policy header'
        );
    });

    it('reports a page that does not answer, and only GETs without cookies', async () => {
        const seen = [];
        const problems = await runSmoke('https://site.example', {
            fetch: async (url, options) => {
                seen.push({ path: url.pathname, method: options.method, cookie: options.headers.Cookie });
                if (url.pathname === '/sitemap.xml')
                    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } });
                return { status: 200, headers: headers({ 'content-security-policy': 'x' }) };
            }
        });
        assert.deepEqual(problems, ['/sitemap.xml did not answer (TypeError: ENOTFOUND)']);
        assert.deepEqual(
            seen.map((call) => call.path),
            ['/', '/login', '/robots.txt', '/sitemap.xml']
        );
        assert.ok(seen.every((call) => call.method === 'GET' && call.cookie === undefined));
    });

    describe('against the app itself', { skip: skipWithoutDb }, () => {
        let app;
        before(async () => {
            app = await startTestApp();
        });
        after(() => app?.close());

        it('every smoke page passes on a fresh app', async () => {
            assert.deepEqual(await runSmoke(app.baseUrl), []);
        });
    });
});
