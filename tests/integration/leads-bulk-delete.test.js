import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { LEAD_BULK_DELETE_MAX } from '../../src/constants.js';

// CLD-027: a planner ticks junk inquiries from their form and deletes them together. Only their
// own form leads that were never booked can go, whatever ids are sent.

const PASSWORD = 'correct horse battery';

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
    await client.get('/leads');
    return client;
};

describe('deleting selected form inquiries (CLD-027)', { skip: skipWithoutDb }, () => {
    let app;
    let pia;

    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const userId = async (email) => (await one('SELECT id FROM users WHERE email = $1;', [email])).id;
    const lead = async (email, name, { viaForm = true, stage = 'inquiry', weddingId = null } = {}) =>
        (
            await one(
                `INSERT INTO leads (user_id, name, via_form, stage, wedding_id) VALUES ($1, $2, $3, $4, $5) RETURNING id;`,
                [await userId(email), name, viaForm, stage, weddingId]
            )
        ).id;
    const exists = async (id) => Boolean(await one('SELECT id FROM leads WHERE id = $1;', [id]));
    /** Posts the form with several lead_ids fields, as ticked boxes send them. */
    const deleteSelected = async (client, ids, returnTo = '/leads') => {
        await client.get('/leads');
        const body = new URLSearchParams([
            ['_csrf', client.csrfToken],
            ['return_to', returnTo],
            ...ids.map((id) => ['lead_ids', id])
        ]);
        return client.request('/leads/delete-selected', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body
        });
    };

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        await registerPlanner(app.baseUrl, 'Pete', 'pete@example.com');
    });

    beforeEach(() => q('DELETE FROM leads;'));

    after(() => app?.close());

    it('offers a tick box only on form inquiries that were not booked', async () => {
        const spam = await lead('pia@example.com', 'Spam Bot');
        const typed = await lead('pia@example.com', 'Typed Tia', { viaForm: false });
        const booked = await lead('pia@example.com', 'Booked Bo', { stage: 'booked' });
        const page = (await pia.get('/leads')).body;
        assert.match(page, new RegExp(`name="lead_ids" value="${spam}" form="delete-selected-leads"`));
        assert.doesNotMatch(page, new RegExp(`value="${typed}"`));
        assert.doesNotMatch(page, new RegExp(`value="${booked}"`));
        assert.match(page, /id="delete-selected-leads"/);
        assert.match(page, /Select Spam Bot to delete/);
    });

    it('shows no delete form when nothing can be ticked', async () => {
        await lead('pia@example.com', 'Typed Tia', { viaForm: false });
        assert.doesNotMatch((await pia.get('/leads')).body, /delete-selected-leads/);
    });

    it('deletes the ticked inquiries and keeps every other lead', async () => {
        const a = await lead('pia@example.com', 'Spam A');
        const b = await lead('pia@example.com', 'Spam B');
        const keep = await lead('pia@example.com', 'Real inquiry');
        const response = await deleteSelected(pia, [a, b, a]);
        assert.equal(response.status, 302);
        assert.equal(response.location, '/leads');
        assert.equal(await exists(a), false);
        assert.equal(await exists(b), false);
        assert.equal(await exists(keep), true);
        assert.match((await pia.get('/leads')).body, /2 inquiries deleted\./);
        await deleteSelected(pia, [keep]);
        assert.match((await pia.get('/leads')).body, /1 inquiry deleted\./);
    });

    it('never deletes typed-in leads, booked leads or another planner’s, whatever ids are sent', async () => {
        const typed = await lead('pia@example.com', 'Typed Tia', { viaForm: false });
        const booked = await lead('pia@example.com', 'Booked Bo', { stage: 'booked' });
        const wedding = await one(`INSERT INTO weddings (name) VALUES ('Lost wedding') RETURNING id;`);
        const linked = await lead('pia@example.com', 'Linked Li', { stage: 'lost', weddingId: wedding.id });
        const petes = await lead('pete@example.com', 'Pete spam');
        await deleteSelected(pia, [typed, booked, linked, petes, 'not-an-id']);
        for (const id of [typed, booked, linked, petes]) assert.equal(await exists(id), true);
        assert.match((await pia.get('/leads')).body, /Tick at least one inquiry to delete\./);
    });

    it('keeps the filter it came from, refuses too many at once and needs a CSRF token', async () => {
        const a = await lead('pia@example.com', 'Spam A');
        const response = await deleteSelected(pia, [a], '/leads?view=board');
        assert.equal(response.location, '/leads?view=board');
        const many = Array.from(
            { length: LEAD_BULK_DELETE_MAX + 1 },
            (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
        );
        const keep = await lead('pia@example.com', 'Spam B');
        await deleteSelected(pia, [keep, ...many]);
        assert.equal(await exists(keep), true);
        assert.match(
            (await pia.get('/leads')).body,
            new RegExp(`Tick at most ${LEAD_BULK_DELETE_MAX} inquiries at a time\\.`)
        );
        const forged = await pia.post('/leads/delete-selected', { _csrf: null, lead_ids: keep });
        assert.equal(forged.status, 403);
        assert.equal(await exists(keep), true);
    });

    it('is for planners only', async () => {
        const spam = await lead('pete@example.com', 'Pete spam');
        const cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        const response = await cora.post('/leads/delete-selected', { lead_ids: spam });
        assert.equal(response.status, 404);
        const visitor = new TestClient(app.baseUrl);
        assert.equal((await visitor.post('/leads/delete-selected', { lead_ids: spam })).status, 302);
        assert.equal(await exists(spam), true);
    });
});
