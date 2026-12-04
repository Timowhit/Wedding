import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';

const PASSWORD = 'correct horse battery';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

const registerPlanner = async (baseUrl, name, email, businessName = '') => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: businessName,
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return client;
};

/** The planner's inquiry link path, read from /leads. */
const formPathOf = async (planner) => {
    const match = (await planner.get('/leads')).body.match(/https?:\/\/[^"<\s]+(\/inquire\/[A-Za-z0-9_-]+)/);
    return match?.[1] ?? null;
};

describe('public inquiry form: couples ask a planner, and a lead appears', { skip: skipWithoutDb }, () => {
    let app;
    let pia; // planner
    let cora; // a couple, not a planner
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const leadNamed = (name) => one(`SELECT * FROM leads WHERE name = $1;`, [name]);

    const inquiry = (fields) => ({
        name: 'Sam & Alex',
        email: 'sam@example.com',
        phone: '',
        wedding_date: '',
        guests: '',
        budget: '',
        message: '',
        website: '',
        ...fields
    });

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com', 'Pia Plans Weddings');
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
    });
    after(() => app?.close());

    it('the form is off until the planner turns it on', async () => {
        assert.equal(await formPathOf(pia), null);
        const on = await pia.post('/leads/form', { action: 'on' });
        assert.equal(on.location, '/leads');
        assert.match(await formPathOf(pia), /^\/inquire\//);
    });

    it('a visitor sends an inquiry; it becomes a lead due today, marked as from the form', async () => {
        const path = await formPathOf(pia);
        const visitor = new TestClient(app.baseUrl);
        const page = await visitor.get(path);
        assert.equal(page.status, 200);
        assert.match(textOf(page.body), /Pia Plans Weddings/);
        assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/);

        const sent = await visitor.post(
            path,
            inquiry({
                email: 'Sam@Example.com',
                phone: '555 0100',
                wedding_date: '2027-09-18',
                guests: '120',
                budget: '35000',
                message: 'Barn venue, outdoor ceremony'
            })
        );
        assert.equal(sent.status, 302);
        assert.equal(sent.location, `${path}?sent=1`);
        assert.match(textOf((await visitor.get(sent.location)).body), /Thank you/);

        const lead = await leadNamed('Sam & Alex');
        assert.equal(lead.stage, 'inquiry');
        assert.equal(lead.via_form, true);
        assert.equal(lead.email, 'sam@example.com');
        assert.equal(lead.guests, 120);
        assert.equal(lead.notes, 'Barn venue, outdoor ceremony');
        assert.equal((await one(`SELECT to_char($1::date, 'YYYY-MM-DD') AS d;`, [lead.follow_up_on])).d, todayIso());

        const board = (await pia.get('/leads')).body;
        const at = board.lastIndexOf('>Sam &amp; Alex</a>');
        const card = board.slice(board.lastIndexOf('<li', at), board.indexOf('</li>', at));
        assert.match(card, /lead--due/);
        assert.match(textOf(card), /From your inquiry form/);
    });

    it('wrong values are shown again with what was typed', async () => {
        const visitor = new TestClient(app.baseUrl);
        const path = await formPathOf(pia);
        await visitor.get(path);
        const response = await visitor.post(path, inquiry({ name: '', email: 'nope', guests: 'lots' }));
        assert.equal(response.status, 400);
        for (const field of ['name', 'email', 'guests']) {
            assert.match(response.body, new RegExp(`id="inquiry-${field}"[^>]*aria-invalid="true"`), field);
        }
        assert.match(response.body, /value="nope"/);
        const missing = await visitor.post(path, inquiry({ name: 'No email', email: '' }));
        assert.equal(missing.status, 400);
        assert.equal(await leadNamed('No email'), undefined);
    });

    it('a bot that fills the hidden field is thanked, and nothing is saved', async () => {
        const visitor = new TestClient(app.baseUrl);
        const path = await formPathOf(pia);
        await visitor.get(path);
        const response = await visitor.post(path, inquiry({ name: 'Spam bot', website: 'http://spam.example' }));
        assert.equal(response.location, `${path}?sent=1`);
        assert.equal(await leadNamed('Spam bot'), undefined);
    });

    it('a planner takes only so many form inquiries a day', async () => {
        const path = await formPathOf(pia);
        const { id: userId } = await one(`SELECT id FROM users WHERE email = 'pia@example.com';`);
        await q(
            `INSERT INTO leads (user_id, name, via_form) SELECT $1, 'Flood ' || n, true FROM generate_series(1, 50) n;`,
            [userId]
        );
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(path);
        const response = await visitor.post(path, inquiry({ name: 'One too many' }));
        assert.equal(response.status, 429);
        assert.equal(await leadNamed('One too many'), undefined);
        await q(`DELETE FROM leads WHERE name LIKE 'Flood %';`);
    });

    it('a new link replaces the old one, and turning it off closes the form', async () => {
        const old = await formPathOf(pia);
        await pia.post('/leads/form', { action: 'new' });
        const fresh = await formPathOf(pia);
        assert.notEqual(fresh, old);
        const visitor = new TestClient(app.baseUrl);
        assert.equal((await visitor.get(old)).status, 404);
        assert.equal((await visitor.get(fresh)).status, 200);

        await pia.post('/leads/form', { action: 'off' });
        assert.equal(await formPathOf(pia), null);
        assert.equal((await visitor.get(fresh)).status, 404);
        assert.equal((await visitor.get('/inquire/not a key')).status, 404);
    });

    it('only planners have an inquiry form', async () => {
        await cora.get('/');
        assert.equal((await cora.post('/leads/form', { action: 'on' })).status, 404);
    });
});
