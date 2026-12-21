import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// CLD-018 release 2: shared client weddings. The owner of a planner wedding adds a colleague from
// their company as a co-planner (editor). Nobody else can, nobody outside the company can be added,
// and leaving or being removed from the company ends those memberships, and only those.

const PASSWORD = 'correct horse battery';
// Billing on, so plans gate features (without it nobody is limited).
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

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('shared client weddings (Agency plan)', { skip: skipWithoutDb }, () => {
    let app;
    const people = {};
    const ids = {};
    const weddings = {};
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    const registerPlanner = async (key, name) => {
        const client = new TestClient(app.baseUrl);
        await client.get('/register?as=planner');
        const done = await client.post('/register', {
            as: 'planner',
            name,
            email: `${key}@example.com`,
            business_name: '',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        assert.equal(done.status, 302, `${key} registered`);
        await client.get('/planner');
        ids[key] = (await one(`SELECT id FROM users WHERE email = $1;`, [`${key}@example.com`])).id;
        people[key] = client;
    };
    const setPlan = (key, plan) =>
        q(
            `UPDATE users SET plan = $2, subscription_status = $3, trial_ends_at = NOW() - INTERVAL '1 day' WHERE id = $1;`,
            [ids[key], plan, plan ? 'active' : null]
        );
    const company = async (admin, name, members) => {
        const agency = (
            await one(`INSERT INTO agencies (name, created_by) VALUES ($1, $2) RETURNING id;`, [name, ids[admin]])
        ).id;
        await q(`INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'admin');`, [
            agency,
            ids[admin]
        ]);
        for (const key of members) {
            await q(`INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'planner');`, [
                agency,
                ids[key]
            ]);
        }
        return agency;
    };
    const newWedding = async (key, name) => {
        await people[key].post('/planner/weddings', { name, wedding_date: '2027-09-09' });
        weddings[name] = (await one(`SELECT id FROM weddings WHERE name = $1;`, [name])).id;
        return open(key, name);
    };
    const open = async (key, name) => {
        await people[key].post(`/planner/weddings/${weddings[name]}/open`, {});
        await people[key].get('/settings');
    };
    const membership = (key, name) =>
        one(`SELECT role, agency_id FROM wedding_members WHERE wedding_id = $1 AND user_id = $2;`, [
            weddings[name],
            ids[key]
        ]);
    const settings = async (key) => textOf((await people[key].get('/settings')).body);

    before(async () => {
        app = await startTestApp(STRIPE_ENV);
        for (const [key, name] of [
            ['ada', 'Ada Admin'],
            ['ben', 'Ben Planner'],
            ['cal', 'Cal Planner'],
            ['zed', 'Zed Other'],
            ['yan', 'Yan Other'],
            ['pia', 'Pia Pro']
        ]) {
            await registerPlanner(key, name);
        }
        await setPlan('ada', 'agency');
        await setPlan('zed', 'agency');
        await setPlan('pia', 'professional');
        for (const key of ['ben', 'cal', 'yan']) await setPlan(key, null);
        ids.bloom = await company('ada', 'Bloom & Co', ['ben', 'cal']);
        ids.other = await company('zed', 'Zed Events', ['yan']);
        await newWedding('ada', 'Ada Client');
        await newWedding('ben', 'Ben Client');
        await newWedding('zed', 'Zed Client');
        await newWedding('pia', 'Pia Client');
    });
    after(() => app?.close());

    it('offers the owner only colleagues from their own company, not yet in the wedding', async () => {
        await open('ada', 'Ada Client');
        const page = (await people.ada.get('/settings')).body;
        assert.match(page, /Add a co-planner from your company/);
        assert.match(page, new RegExp(`<option value="${ids.ben}">Ben Planner</option>`));
        assert.match(page, new RegExp(`<option value="${ids.cal}">Cal Planner</option>`));
        assert.doesNotMatch(page, /Yan Other|Zed Other|Pia Pro/);

        assert.doesNotMatch(await settings('pia'), /co-planner from your company/, 'no company, no offer');
    });

    it('adds a colleague as a co-planner, who then finds the wedding and can edit it', async () => {
        const added = await people.ada.post('/settings/members/colleague', { colleague: ids.ben });
        assert.equal(added.location, '/settings#card-members');
        assert.match(await settings('ada'), /Your colleague is now a co-planner on this wedding\./);
        assert.deepEqual(await membership('ben', 'Ada Client'), { role: 'editor', agency_id: ids.bloom });
        assert.match(await settings('ada'), /ben@example\.com · co-planner from your company/);
        assert.doesNotMatch(
            (await people.ada.get('/settings')).body,
            new RegExp(`<option value="${ids.ben}">`),
            'someone already in the wedding is not offered again'
        );

        assert.match(textOf((await people.ben.get('/planner')).body), /Ada Client/);
        await open('ben', 'Ada Client');
        const guest = await people.ben.post('/guests', { name: 'Shared Guest', rsvp: 'Pending' });
        assert.equal(guest.status, 302);
        assert.ok(
            await one(`SELECT 1 FROM guests WHERE wedding_id = $1 AND name = 'Shared Guest';`, [weddings['Ada Client']])
        );

        // Adding again changes nothing and says so.
        await people.ada.post('/settings/members/colleague', { colleague: ids.ben });
        assert.match(await settings('ada'), /That colleague could not be added/);
    });

    it('refuses anyone outside the company, forged ids and people who are not the owner', async () => {
        for (const colleague of [ids.yan, ids.pia, ids.ada, 'not-a-uuid', '']) {
            await people.ada.post('/settings/members/colleague', { colleague });
        }
        const others = await q(
            `SELECT user_id FROM wedding_members WHERE wedding_id = $1 AND user_id = ANY($2::uuid[]);`,
            [weddings['Ada Client'], [ids.yan, ids.pia]]
        );
        assert.equal(others.rowCount, 0);

        // Ben is an editor on Ada's wedding, not its owner: he cannot add Cal to it.
        await open('ben', 'Ada Client');
        const asEditor = await people.ben.post('/settings/members/colleague', { colleague: ids.cal });
        assert.notEqual(asEditor.location, '/settings#card-members');
        assert.equal(await membership('cal', 'Ada Client'), undefined);

        // Another company's administrator cannot add Ada's planners to their own wedding.
        await open('zed', 'Zed Client');
        await people.zed.post('/settings/members/colleague', { colleague: ids.ben });
        assert.equal(await membership('ben', 'Zed Client'), undefined);

        // A Professional planner (no team feature) is sent to billing.
        await open('pia', 'Pia Client');
        assert.equal(
            (await people.pia.post('/settings/members/colleague', { colleague: ids.ben })).location,
            '/billing'
        );
        assert.equal(await membership('ben', 'Pia Client'), undefined);
    });

    it('stops sharing when the company’s plan is not active', async () => {
        await q(`UPDATE users SET subscription_status = 'canceled' WHERE id = $1;`, [ids.ada]);
        try {
            await open('ada', 'Ada Client');
            assert.doesNotMatch(await settings('ada'), /Add a co-planner from your company/);
            const refused = await people.ada.post('/settings/members/colleague', { colleague: ids.cal });
            assert.notEqual(refused.location, '/settings#card-members');
            assert.equal(await membership('cal', 'Ada Client'), undefined);
        } finally {
            await q(`UPDATE users SET subscription_status = 'active' WHERE id = $1;`, [ids.ada]);
        }
    });

    it('a planner leaving the company loses the shared weddings, and colleagues lose theirs; invites stay', async () => {
        // Ben shares his own wedding with Cal; Cal is also on Ada's wedding by an ordinary invite.
        await open('ben', 'Ben Client');
        await people.ben.post('/settings/members/colleague', { colleague: ids.cal });
        assert.equal((await membership('cal', 'Ben Client')).agency_id, ids.bloom);
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'viewer');`, [
            weddings['Ada Client'],
            ids.cal
        ]);

        await people.ben.post('/agency/leave', {});
        assert.equal(await membership('ben', 'Ada Client'), undefined, 'his co-planner seat on Ada’s wedding goes');
        assert.equal(await membership('cal', 'Ben Client'), undefined, 'Cal’s seat on his wedding goes');
        assert.equal((await membership('ben', 'Ben Client')).role, 'owner', 'his own wedding stays his');
        assert.deepEqual(
            await membership('cal', 'Ada Client'),
            { role: 'viewer', agency_id: null },
            'an ordinary invite is not touched'
        );
    });

    it('the administrator removing a planner ends that planner’s shared weddings too', async () => {
        await open('ada', 'Ada Client');
        await q(`DELETE FROM wedding_members WHERE wedding_id = $1 AND user_id = $2;`, [
            weddings['Ada Client'],
            ids.cal
        ]);
        await people.ada.post('/settings/members/colleague', { colleague: ids.cal });
        assert.equal((await membership('cal', 'Ada Client')).agency_id, ids.bloom);
        await people.ada.post(`/agency/members/${ids.cal}/delete`, {});
        assert.equal(await membership('cal', 'Ada Client'), undefined);
    });

    it('is not offered on a couple’s own wedding', async () => {
        const couple = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        const page = await couple.get('/settings');
        assert.equal(page.status, 200);
        assert.doesNotMatch(textOf(page.body), /co-planner from your company/);
    });

    it('shows the co-planner controls in every language', async () => {
        await q(`INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'planner');`, [
            ids.bloom,
            ids.cal
        ]);
        await open('ada', 'Ada Client');
        for (const [language, label] of [
            ['es', /coorganizador de tu empresa/],
            ['fr', /co-organisateur de votre entreprise/],
            ['pt', /cocerimonialista da sua empresa/]
        ]) {
            await people.ada.post('/language', { language, return_to: '/settings' });
            assert.match(await settings('ada'), label, language);
        }
        await people.ada.post('/language', { language: 'en', return_to: '/settings' });
    });
});
