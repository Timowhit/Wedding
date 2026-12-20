import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('public landing page', { skip: skipWithoutDb }, () => {
    let app;
    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('logged-out visitors get the planner landing page with the founding offer', async () => {
        await app.pool.query('UPDATE founding_counter SET next_number = 13;');
        const page = await new TestClient(app.baseUrl).get('/');
        assert.equal(page.status, 200);
        assert.match(page.body, /Start now/);
        assert.match(page.body, /40%/);
        assert.match(page.body, /first 100 planners/);
        assert.match(page.body, /40% for the first 20, 30% for the next 30 and 20% for the next 50/);
        assert.match(page.body, /88 spots left/);
        assert.match(page.body, /href="\/register\?as=planner"/);
        assert.match(page.body, /href="\/register\?as=couple"/);
        assert.doesNotMatch(page.body, /Coming next/, 'nothing is listed as coming next right now');
        assert.doesNotMatch(page.body, /Sign up/i);
        assert.doesNotMatch(page.body, /<script[^>]+src="https?:/, 'no third-party scripts');
    });

    it('compares spreadsheets with Forever Planner in a table with row and column headers (CLD-032)', async () => {
        const page = (await new TestClient(app.baseUrl).get('/')).body;
        assert.match(page, /<h2 id="compare-heading"[^>]*>Spreadsheets or Forever Planner<\/h2>/);
        assert.match(page, /<th scope="col">With spreadsheets<\/th>\s*<th scope="col">With Forever Planner<\/th>/);
        assert.equal([...page.matchAll(/<table class="landing-compare">[\s\S]*?<\/table>/g)].length, 1);
        const rows = [
            ...page.match(/<table class="landing-compare">[\s\S]*?<\/table>/)[0].matchAll(/<th scope="row">/g)
        ];
        assert.equal(rows.length, 5);
        assert.match(page, /Guests answer from their own RSVP link/);
        const spanish = await new TestClient(app.baseUrl).request('/', { headers: { 'accept-language': 'es' } });
        assert.match(spanish.body, /Hojas de cálculo o Forever Planner/);
    });

    it('shows real screenshots that exist', async () => {
        const page = await new TestClient(app.baseUrl).get('/');
        const images = [...page.body.matchAll(/<img[^>]+src="(\/images\/[^"]+)"/g)].map((m) => m[1]);
        assert.ok(images.length >= 4, 'at least four screenshots');
        for (const src of images) {
            await access(new URL(`../../public${src}`, import.meta.url));
            assert.equal((await new TestClient(app.baseUrl).get(src)).status, 200, src);
        }
        assert.ok(
            [...page.body.matchAll(/<img (?![^>]*alt="")[^>]*alt="[^"]+"/g)].length >= 4,
            'screenshots have alt text'
        );
    });

    it('compares the plans in detail, marking the lead pipeline as Professional and Agency only', async () => {
        const page = await new TestClient(app.baseUrl).get('/');
        assert.match(page.body, /Compare plans in detail/);
        assert.match(
            page.body,
            /<th scope="col">Solo<\/th><th scope="col">Professional<\/th><th scope="col">Agency<\/th>/
        );
        const leadRow = page.body.match(
            /<th scope="row">Lead pipeline from first inquiry to booked wedding<\/th>([\s\S]*?)<\/tr>/
        );
        assert.ok(leadRow, 'the lead pipeline row is shown');
        const marks = [...leadRow[1].matchAll(/plan-compare__mark--(\w+)/g)].map((m) => m[1]);
        assert.deepEqual(marks, ['no', 'yes', 'yes']);
        assert.match(leadRow[1], /<span class="visually-hidden">Not included<\/span>/, 'marks are read out');
        assert.match(page.body, /up to 10 MB per file and 250 MB per wedding/);
        assert.match(page.body, /free 14-day trial includes everything in Professional/);
        const spanish = await new TestClient(app.baseUrl).request('/', { headers: { 'accept-language': 'es' } });
        assert.match(spanish.body, /Compara los planes en detalle/);
    });

    it('says the founding offer has ended once the 100 spots are gone', async () => {
        await app.pool.query('UPDATE founding_counter SET next_number = 101;');
        const page = await new TestClient(app.baseUrl).get('/');
        assert.match(page.body, /The founding offer has ended/);
        assert.doesNotMatch(page.body, /spots left/);
    });

    it('the planner sign-up button claims a founding spot while any are left, then offers a free account (REQ-006)', async () => {
        const visitor = new TestClient(app.baseUrl);
        await app.pool.query('UPDATE founding_counter SET next_number = 13;');
        for (const path of ['/register?as=planner', '/start']) {
            const page = await visitor.get(path);
            assert.equal(page.status, 200, path);
            assert.match(page.body, /Claim my founding membership/, path);
            assert.match(
                page.body,
                /comes off your Forever Planner subscription, on any plan, monthly or yearly/,
                path
            );
            assert.match(page.body, /No credit card required/, path);
        }
        const couple = await visitor.get('/register?as=couple');
        assert.doesNotMatch(couple.body, /Claim my founding membership|No credit card required/, 'couples never pay');

        await app.pool.query('UPDATE founding_counter SET next_number = 101;');
        for (const path of ['/register?as=planner', '/start']) {
            const page = await visitor.get(path);
            assert.match(page.body, /Create my free planner account/, path);
            assert.doesNotMatch(page.body, /Claim my founding membership|spots left/, path);
            assert.match(page.body, /No credit card required/, path);
        }
        const spanish = new TestClient(app.baseUrl);
        await spanish.post('/language', { language: 'es', return_to: '/' });
        assert.match((await spanish.get('/register?as=planner')).body, /Crear mi cuenta gratuita de organizador/);
    });

    it('logged-in members still get their dashboard at /', async () => {
        const couple = await registeredClient(app.baseUrl, 'Lia', 'lia@example.com');
        const page = await couple.get('/');
        assert.equal(page.status, 200);
        assert.match(page.body, /<em>Our<\/em> wedding dashboard/);
    });

    it('is translated', async () => {
        const page = await new TestClient(app.baseUrl).request('/', { headers: { 'accept-language': 'es' } });
        assert.match(page.body, /<html lang="es"/);
        assert.match(page.body, /Empieza ahora/);
    });

    it('speaks French and Brazilian Portuguese too, with each language in the picker', async () => {
        const french = await new TestClient(app.baseUrl).request('/', { headers: { 'accept-language': 'fr-FR' } });
        assert.match(french.body, /<html lang="fr"/);
        assert.match(french.body, /Tous les <em>mariages<\/em> de vos clients/);
        const portuguese = await new TestClient(app.baseUrl).request('/', { headers: { 'accept-language': 'pt-BR' } });
        assert.match(portuguese.body, /<html lang="pt"/);
        assert.match(portuguese.body, /Começar agora/);
        assert.match(portuguese.body, /<option value="fr"[^>]*>Français<\/option>/);
        assert.match(portuguese.body, /<option value="pt"[^>]*>Português \(Brasil\)<\/option>/);
    });
});
