import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('guest RSVP links: guests answer for themselves', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const guest = (name) => one(`SELECT * FROM guests WHERE name = $1;`, [name]);
    const linkFor = async (name) => `/rsvp/${(await guest(name)).rsvp_token}`;

    before(async () => {
        app = await startTestApp({ APP_TIME_ZONE: 'America/Los_Angeles' });
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        await q(`UPDATE weddings SET name = 'Ana & Luis', wedding_date = '2027-06-12' WHERE id = $1;`, [weddingId]);
        await q(
            `INSERT INTO guests (wedding_id, name, plus_one) VALUES ($1, 'Maria Lopez', 'Guest'), ($1, 'Tom Reed', NULL), ($1, 'Secret Cousin', NULL);`,
            [weddingId]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the RSVP links panel starts folded and says how many guests have no link yet (QA-015)', async () => {
        const page = (await ana.get('/guests')).body;
        assert.match(
            page,
            /<details class="card disclosure rsvp-links"\s*>\s*<summary>Guest RSVP links <span class="disclosure__note">· 3 guests have no link yet<\/span><\/summary>/
        );
    });

    it('an editor creates a private link for every guest, shown on the guest list', async () => {
        await ana.get('/guests');
        const made = await ana.post('/guests/rsvp-links', {});
        assert.equal(made.location, '/guests');
        const maria = await guest('Maria Lopez');
        assert.match(maria.rsvp_token, /^[A-Za-z0-9_-]{40,}$/, 'long and unguessable');
        assert.notEqual(maria.rsvp_token, (await guest('Tom Reed')).rsvp_token);
        const page = await ana.get('/guests');
        assert.match(page.body, new RegExp(`/rsvp/${maria.rsvp_token}`));
        await ana.post('/guests/rsvp-links', {});
        assert.equal((await guest('Maria Lopez')).rsvp_token, maria.rsvp_token, 'existing links are kept');
        assert.doesNotMatch(
            (await ana.get('/guests')).body,
            /class="disclosure__note"/,
            'no note once every guest has a link'
        );
    });

    it('viewers neither see the links nor make them', async () => {
        const page = await viewer.get('/guests');
        assert.doesNotMatch(page.body, /\/rsvp\/[A-Za-z0-9_-]{20,}/);
        await viewer.post('/guests/rsvp-links', {});
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM guests WHERE rsvp_token IS NULL;`)).n, 0);
    });

    it('a guest opens their link without signing in and sees only their own invitation', async () => {
        const visitor = new TestClient(app.baseUrl);
        const page = await visitor.get(await linkFor('Maria Lopez'));
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Ana & Luis/);
        assert.match(text, /Maria Lopez/);
        assert.match(text, /Saturday, June 12, 2027/);
        assert.doesNotMatch(text, /Tom Reed|Secret Cousin/);
        assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/);
        assert.match(page.body, /name="plus_one"/, 'a plus-one may be named');
        const tom = await visitor.get(await linkFor('Tom Reed'));
        assert.doesNotMatch(tom.body, /name="plus_one"/, 'no plus-one unless one is allowed');
        assert.equal((await visitor.get('/rsvp/not-a-real-token-at-all-0000000000000000')).status, 404);
    });

    it('the guest answers; the couple sees it on the guest list', async () => {
        const visitor = new TestClient(app.baseUrl);
        const link = await linkFor('Maria Lopez');
        await visitor.get(link);
        const saved = await visitor.post(link, {
            attending: 'yes',
            meal: 'Fish',
            diet: 'No nuts',
            accessibility: 'Step-free seat',
            plus_one: 'Jon Lopez',
            rsvp: 'Pending',
            name: 'Hacked'
        });
        assert.equal(saved.location, link);
        const row = await guest('Maria Lopez');
        assert.equal(row.rsvp, 'Confirmed');
        assert.equal(row.meal, 'Fish');
        assert.equal(row.diet, 'No nuts');
        assert.equal(row.accessibility, 'Step-free seat');
        assert.equal(row.plus_one, 'Jon Lopez');
        assert.equal(row.name, 'Maria Lopez', 'the name is not theirs to change');
        assert.ok(row.rsvp_answered_at);
        assert.match(textOf((await visitor.get(link)).body), /Thank you/);
        assert.match(textOf((await ana.get('/guests')).body), /Answered online/);

        const tomLink = await linkFor('Tom Reed');
        await visitor.get(tomLink);
        await visitor.post(tomLink, { attending: 'no', plus_one: 'Sneaky Extra' });
        const tom = await guest('Tom Reed');
        assert.equal(tom.rsvp, 'Declined');
        assert.equal(tom.plus_one, null, 'no plus-one added when none was allowed');
    });

    it('an answer needs yes or no; what was typed is kept', async () => {
        const visitor = new TestClient(app.baseUrl);
        const link = await linkFor('Secret Cousin');
        await visitor.get(link);
        const bad = await visitor.post(link, { attending: '', meal: 'Veggie' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /value="Veggie"/);
        assert.equal((await guest('Secret Cousin')).rsvp, 'Pending');
    });

    it('after the closing date the page says so and changes are refused', async () => {
        await ana.get('/guests');
        await ana.post('/guests/rsvp-settings', { rsvp_closes_on: '2020-01-01' });
        const visitor = new TestClient(app.baseUrl);
        const link = await linkFor('Secret Cousin');
        const page = await visitor.get(link);
        assert.match(textOf(page.body), /closed/i);
        assert.doesNotMatch(page.body, /name="attending"/);
        const late = await visitor.post(link, { attending: 'yes' });
        assert.equal(late.status, 400);
        assert.equal((await guest('Secret Cousin')).rsvp, 'Pending');
        await ana.post('/guests/rsvp-settings', { rsvp_closes_on: '' });
        assert.match((await visitor.get(link)).body, /name="attending"/);
    });

    it('a new link replaces the old one, which stops working', async () => {
        const maria = await guest('Maria Lopez');
        await ana.get('/guests');
        await ana.post(`/guests/${maria.id}/rsvp-link`, {});
        const fresh = await guest('Maria Lopez');
        assert.notEqual(fresh.rsvp_token, maria.rsvp_token);
        const visitor = new TestClient(app.baseUrl);
        assert.equal((await visitor.get(`/rsvp/${maria.rsvp_token}`)).status, 404);
        assert.equal((await visitor.get(`/rsvp/${fresh.rsvp_token}`)).status, 200);
    });

    it('the couple changing a status afterwards clears the online answer', async () => {
        const maria = await guest('Maria Lopez');
        assert.ok(maria.rsvp_answered_at);
        await ana.get('/guests');
        await ana.post(`/guests/${maria.id}/rsvp`, { rsvp: 'Pending', return_to: '/guests' });
        assert.equal((await guest('Maria Lopez')).rsvp_answered_at, null);
        const page = textOf((await new TestClient(app.baseUrl).get(await linkFor('Maria Lopez'))).body);
        assert.doesNotMatch(page, /You told us/);
    });

    it('the day of an online answer is the wedding’s day, not the server’s', async () => {
        await q(
            `UPDATE guests SET rsvp = 'Confirmed', rsvp_answered_at = '2027-06-02T03:00:00Z' WHERE name = 'Tom Reed';`
        );
        const page = textOf((await new TestClient(app.baseUrl).get(await linkFor('Tom Reed'))).body);
        assert.match(page, /Tuesday, June 1, 2027/, '8 pm in Los Angeles is still June 1');
        assert.match(textOf((await ana.get('/guests')).body), /Answered online Tuesday, June 1, 2027/);
    });

    it('a guest can say their plus-one is not coming after all', async () => {
        await q(`UPDATE guests SET plus_one = 'Guest' WHERE name = 'Secret Cousin';`);
        const visitor = new TestClient(app.baseUrl);
        const link = await linkFor('Secret Cousin');
        await visitor.get(link);
        await visitor.post(link, { attending: 'yes', plus_one: '' });
        assert.equal((await guest('Secret Cousin')).plus_one, '', 'still allowed, but nobody named');
        const page = await visitor.get(link);
        assert.match(page.body, /name="plus_one"/, 'they can still name one later');
    });

    it('a wrong closing date is shown on the guest list with the error', async () => {
        await ana.get('/guests');
        const bad = await ana.post('/guests/rsvp-settings', { rsvp_closes_on: '2027-02-30' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /id="rsvp_closes_on"[^>]*value="2027-02-30"[^>]*aria-invalid="true"/);
    });

    it('the answer buttons are required and point at the error', async () => {
        const page = await new TestClient(app.baseUrl).get(await linkFor('Secret Cousin'));
        assert.match(page.body, /<input type="radio" name="attending" value="yes"[^>]*required/);
    });
    it('a signed-in planner opening a guest link keeps their saved offline pages', async () => {
        const page = await ana.get(await linkFor('Tom Reed'));
        assert.equal(page.status, 200);
        assert.equal(page.headers.get('x-fp-wedding'), null);
        assert.doesNotMatch(page.body, /<body[^>]*data-offline/);
    });

    it('opening links is rate-limited too, so link scanners cannot pile up sessions', async () => {
        const visitor = new TestClient(app.baseUrl);
        const link = await linkFor('Tom Reed');
        let last;
        for (let i = 0; i < 61; i += 1) last = await visitor.get(link);
        assert.equal(last.status, 429);
    });
});
