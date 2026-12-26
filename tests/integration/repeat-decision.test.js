import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMATION_LIMIT, AUTOMATION_TEXT_MAX } from '../../src/constants.js';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-106: after a decision's own template was used, "Do this every time" opens the automation
// form filled in from it.

const PASSWORD = 'correct horse battery';
const ITEMS = [{ text: 'Book the string quartet', category: 'Music', daysBefore: 120 }];
const LINK = 'Do this every time';
const STRIPE_ENV = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    STRIPE_PRICE_SOLO_MONTH: 'price_solo_m',
    STRIPE_PRICE_SOLO_YEAR: 'price_solo_y',
    STRIPE_PRICE_PROFESSIONAL_MONTH: 'price_pro_m',
    STRIPE_PRICE_PROFESSIONAL_YEAR: 'price_pro_y',
    STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
    STRIPE_PRICE_AGENCY_YEAR: 'price_agency_y'
};

describe('do this every time (REQ-106)', { skip: skipWithoutDb }, () => {
    let app;
    let pat; // planner who owns the wedding
    let quinn; // planner outside the wedding
    let cora; // the couple (client)
    let eve; // editor who is not a planner
    let weddingId;
    let templateId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const planner = async (name) => {
        const client = new TestClient(app.baseUrl);
        const email = `${name.toLowerCase()}@example.com`;
        await client.get('/register?as=planner');
        await client.post('/register', { as: 'planner', name, email, password: PASSWORD, confirm_password: PASSWORD });
        return client;
    };
    const join = async (name, role) => {
        const tokensOn = async () =>
            new Set([...(await pat.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]));
        const known = await tokensOn();
        await pat.post('/settings/invites', { email: '', role });
        const token = [...(await tokensOn())].find((t) => !known.has(t));
        const member = await registeredClient(app.baseUrl, name, `${name.toLowerCase()}@example.com`);
        await member.get(`/invite/${token}`);
        await member.post(`/invite/${token}/accept`);
        return member;
    };
    const ask = async (title) => {
        await pat.get('/decisions');
        await pat.post('/decisions', { title, details: '', due_date: '', on_approve_template_id: templateId });
        return (await one('SELECT id FROM decisions WHERE title = $1;', [title])).id;
    };
    const approve = async (id) => {
        await cora.get('/decisions');
        await cora.post(`/decisions/${id}/answer`, { status: 'approved', comment: '' });
    };
    const approved = async (title) => {
        const id = await ask(title);
        await approve(id);
        return id;
    };
    const addRule = (fields = {}) =>
        q(
            `INSERT INTO automations (user_id, name, trigger, filter_value, template_id, enabled)
             SELECT user_id, 'Rule', $2, $3, id, $4 FROM templates WHERE id = $1;`,
            [templateId, fields.trigger ?? 'decision_approved', fields.filter ?? null, fields.enabled ?? true]
        );
    const offered = async (client = pat) => (await client.get('/decisions')).body.includes(LINK);
    const isFilledIn = (body) => body.includes('Filled in from');
    /** The add form's panel, where the filled-in values are. */
    const panel = (body) => body.match(/<details class="card add-panel" id="add-automation"[\s\S]*?<\/details>/)[0];

    before(async () => {
        app = await startTestApp();
        pat = await planner('Pat');
        quinn = await planner('Quinn');
        await pat.get('/planner');
        await pat.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: '2031-06-14' });
        weddingId = (await one(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).id;
        cora = await join('Cora', 'client');
        eve = await join('Eve', 'editor');
        templateId = (
            await one(
                `INSERT INTO templates (user_id, kind, name, items)
                 SELECT id, 'checklist', 'Music bookings', $1::jsonb FROM users WHERE email = 'pat@example.com'
                 RETURNING id;`,
                [JSON.stringify(ITEMS)]
            )
        ).id;
        await q(
            `INSERT INTO templates (user_id, kind, name, items)
             SELECT id, 'checklist', 'Quinn list', $1::jsonb FROM users WHERE email = 'quinn@example.com';`,
            [JSON.stringify(ITEMS)]
        );
    });
    beforeEach(async () => {
        await q('DELETE FROM automations;');
        await q('DELETE FROM decisions WHERE wedding_id = $1;', [weddingId]);
    });
    after(() => app?.close());

    it('offers it once the template was used, and the filled-in form saves a rule', async () => {
        const id = await ask('Choose the "ceremony" music & band');
        assert.equal(await offered(), false, 'not before the approval');
        await approve(id);
        const decisions = (await pat.get('/decisions')).body;
        assert.ok(decisions.includes(`href="/automations?decision=${id}#add-automation"`));

        const form = panel((await pat.get(`/automations?decision=${id}`)).body);
        assert.match(form, /^<details[^>]* open>/);
        assert.ok(isFilledIn(form));
        assert.match(form, /<option value="decision_approved" selected/);
        assert.match(form, new RegExp(`<option value="${templateId}" selected`));
        const escaped = 'value="Choose the &#34;ceremony&#34; music &amp; band"';
        assert.equal(form.split(escaped).length - 1, 2, 'the name and the title text');

        const saved = await pat.post('/automations', {
            name: 'Ceremony music',
            trigger: 'decision_approved',
            category: '',
            title_contains: 'ceremony',
            template_id: templateId
        });
        assert.equal(saved.status, 302);
        assert.equal(await offered(), false, 'a rule covers it now');
        assert.equal(isFilledIn((await pat.get(`/automations?decision=${id}`)).body), false);
    });

    it('only a rule that would match hides it, also when turned off', async () => {
        await approved('Choose the ceremony music');
        await addRule({ filter: 'cake' });
        await addRule({ trigger: 'vendor_booked' });
        assert.equal(await offered(), true);
        await addRule({ filter: 'CEREMONY', enabled: false });
        assert.equal(await offered(), false);
    });

    it('is not offered at the limit of automations', async () => {
        await approved('Choose the ceremony music');
        for (let i = 0; i < AUTOMATION_LIMIT; i += 1) await addRule({ filter: `other ${i}` });
        assert.equal(await offered(), false);
    });

    it('nobody else is offered it or can read the decision through the link', async () => {
        const id = await approved('Choose the ceremony music');
        assert.equal(await offered(cora), false, 'the couple');
        assert.equal(await offered(eve), false, 'an editor who is not a planner');
        const { status, body } = await quinn.get(`/automations?decision=${id}`);
        assert.equal(status, 200);
        assert.equal(isFilledIn(body), false);
        assert.doesNotMatch(body, /ceremony music/);
    });

    it('a planner no longer in the wedding gets the empty form', async () => {
        const id = await approved('Choose the ceremony music');
        await q(`UPDATE wedding_members SET role = 'viewer' WHERE wedding_id = $1 AND role = 'owner';`, [weddingId]);
        try {
            assert.equal(isFilledIn((await pat.get(`/automations?decision=${id}`)).body), false);
        } finally {
            await q(
                `UPDATE wedding_members SET role = 'owner' WHERE wedding_id = $1
                 AND user_id = (SELECT id FROM users WHERE email = 'pat@example.com');`,
                [weddingId]
            );
        }
    });

    it('ignores ids that are malformed, repeated or unknown', async () => {
        for (const query of ['decision=nope', 'decision=a&decision=b', `decision=${weddingId}`]) {
            const { status, body } = await pat.get(`/automations?${query}`);
            assert.equal(status, 200, query);
            assert.equal(isFilledIn(body), false, query);
        }
    });

    it('cuts a long title to what the form accepts', async () => {
        const id = await approved(`${'a'.repeat(AUTOMATION_TEXT_MAX - 1)}🎻 music`);
        const form = panel((await pat.get(`/automations?decision=${id}`)).body);
        assert.ok(form.includes(`value="${'a'.repeat(AUTOMATION_TEXT_MAX - 1)}"`));
    });

    it('is not offered on a plan without automations', async () => {
        await approved('Choose the ceremony music');
        Object.assign(process.env, STRIPE_ENV);
        await q(`UPDATE users SET plan = 'solo', subscription_status = 'active' WHERE email = 'pat@example.com';`);
        try {
            assert.equal(await offered(), false);
            await q(`UPDATE users SET plan = 'professional' WHERE email = 'pat@example.com';`);
            assert.equal(await offered(), true);
        } finally {
            for (const key of Object.keys(STRIPE_ENV)) delete process.env[key];
            await q(`UPDATE users SET plan = NULL, subscription_status = NULL WHERE email = 'pat@example.com';`);
        }
    });
});
