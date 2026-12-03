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

const registerPlanner = async (baseUrl, name, email) => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: '',
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return client;
};

describe('planner time tracking: hours per client wedding', { skip: skipWithoutDb }, () => {
    let app;
    let pia; // planner
    let pete; // another planner
    let cora; // a couple, not a planner
    let rivera;
    let chen;
    let coraWedding;
    const month = todayIso().slice(0, 7);
    const lastMonth = (() => {
        const [y, m] = month.split('-').map(Number);
        return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    })();
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const weddingNamed = async (name) => (await one(`SELECT id FROM weddings WHERE name = $1;`, [name])).id;
    const entryNoted = async (note) => (await one(`SELECT id FROM time_entries WHERE note = $1;`, [note]))?.id;

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        pete = await registerPlanner(app.baseUrl, 'Pete', 'pete@example.com');
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await pia.get('/planner');
        await pia.post('/planner/weddings', { name: 'Rivera wedding' });
        await pia.post('/planner/weddings', { name: 'Chen wedding' });
        rivera = await weddingNamed('Rivera wedding');
        chen = await weddingNamed('Chen wedding');
        coraWedding = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'cora@example.com';`
            )
        ).wedding_id;
        // Pia is only a vendor at Cora's wedding: no time can be logged there.
        await q(
            `INSERT INTO vendors (id, wedding_id, name, category) VALUES (gen_random_uuid(), $1, 'Pia Plans', 'Other');
             INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id)
             SELECT $1, u.id, 'vendor', v.id FROM users u, vendors v WHERE u.email = 'pia@example.com' AND v.wedding_id = $1;`.replaceAll(
                '$1',
                `'${coraWedding}'`
            )
        );
    });
    after(() => app?.close());

    it('a planner logs time on a client wedding, as 1:30 or 2.25 hours', async () => {
        const page = await pia.get('/time');
        assert.equal(page.status, 200);
        assert.match(page.body, new RegExp(`<option value="${rivera}"`));
        assert.match(page.body, new RegExp(`<option value="${chen}"`));
        assert.doesNotMatch(page.body, new RegExp(`<option value="${coraWedding}"`), 'not where they are a vendor');

        const first = await pia.post('/time', {
            wedding_id: rivera,
            worked_on: `${month}-01`,
            hours: '1:30',
            note: 'Venue visit'
        });
        assert.equal(first.status, 302);
        assert.match(first.location, /^\/time/);
        await pia.post('/time', { wedding_id: rivera, worked_on: `${month}-02`, hours: '2.25', note: 'Calls' });
        await pia.post('/time', { wedding_id: chen, worked_on: `${month}-02`, hours: '1', note: 'Kick-off' });
        await pia.post('/time', { wedding_id: rivera, worked_on: `${lastMonth}-20`, hours: '4', note: 'Tasting' });

        const text = textOf((await pia.get('/time')).body);
        assert.match(text, /Venue visit/);
        assert.match(text, /1h 30m/);
        assert.match(text, /2h 15m/);
        assert.match(text, /Rivera wedding 3h 45m/, 'this month’s total per wedding');
        assert.doesNotMatch(text, /Tasting/, 'the list starts at this month');
    });

    it('a month, or every month, and one wedding can be picked', async () => {
        const last = textOf((await pia.get(`/time?month=${lastMonth}`)).body);
        assert.match(last, /Tasting/);
        assert.doesNotMatch(last, /Venue visit/);
        const all = textOf((await pia.get('/time?month=all')).body);
        assert.match(all, /Rivera wedding 7h 45m/);
        const chenOnly = textOf((await pia.get(`/time?wedding=${chen}`)).body);
        assert.match(chenOnly, /Kick-off/);
        assert.doesNotMatch(chenOnly, /Venue visit/);
    });

    it('an hourly rate per wedding turns the hours into an amount to bill', async () => {
        const saved = await pia.post('/time/rates', { wedding_id: rivera, rate: '80' });
        assert.equal(saved.status, 302);
        const text = textOf((await pia.get('/time')).body);
        assert.match(text, /Rivera wedding 3h 45m \$80\.00 \/ hour \$300\.00/);
        await pia.post('/time/rates', { wedding_id: rivera, rate: '' });
        assert.doesNotMatch(textOf((await pia.get('/time')).body), /\$300\.00/, 'a blank rate clears it');
        assert.equal((await pia.post('/time/rates', { wedding_id: coraWedding, rate: '50' })).status, 404);
    });

    it('wrong hours, dates or weddings are shown with the typed values', async () => {
        for (const hours of ['0', '25', 'lots', '1:75']) {
            const bad = await pia.post('/time', { wedding_id: rivera, worked_on: `${month}-03`, hours, note: 'Oops' });
            assert.equal(bad.status, 400, hours);
            assert.match(bad.body, new RegExp(`name="hours"[^>]*value="${hours}"[^>]*aria-invalid="true"`));
        }
        const badDate = await pia.post('/time', { wedding_id: rivera, worked_on: '2026-02-30', hours: '1' });
        assert.equal(badDate.status, 400);
        const notMine = await pia.post('/time', { wedding_id: coraWedding, worked_on: `${month}-03`, hours: '1' });
        assert.equal(notMine.status, 400, 'a wedding where they are only a vendor');
        assert.equal(await entryNoted('Oops'), undefined);
    });

    it('entries are private to the planner who logged them', async () => {
        const peteText = textOf((await pete.get('/time?month=all')).body);
        assert.doesNotMatch(peteText, /Venue visit/);
        const calls = await entryNoted('Calls');
        assert.equal((await pete.post(`/time/${calls}/delete`, {})).status, 404);
        assert.ok(await entryNoted('Calls'));
        assert.equal((await cora.get('/time')).status, 404, 'only planners have time tracking');
    });

    it('a planner can delete their own entry', async () => {
        const calls = await entryNoted('Calls');
        const deleted = await pia.post(`/time/${calls}/delete`, {});
        assert.equal(deleted.status, 302);
        assert.equal(await entryNoted('Calls'), undefined);
        assert.equal((await pia.post('/time/not-an-id/delete', {})).status, 404);
    });

    it('the planner dashboard shows this month’s hours on each wedding card', async () => {
        const text = textOf((await pia.get('/planner')).body);
        assert.match(text, /Time this month 1h 30m/);
        assert.match((await pia.get('/planner')).body, /href="\/time"/);
    });
});
