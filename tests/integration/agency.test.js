import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// CLD-018 release 1: planning companies on the Agency plan. One company per planner, an
// administrator who pays and up to AGENCY_SEATS planners covered by that plan, email invites for
// one address, and no access to anyone's weddings through the company.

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

describe('planning companies (Agency plan)', { skip: skipWithoutDb }, () => {
    let app;
    let email;
    const outbox = [];
    const people = {};
    const ids = {};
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
        await client.get('/planner'); // a fresh CSRF token for the new session
        ids[key] = (await one(`SELECT id FROM users WHERE email = $1;`, [`${key}@example.com`])).id;
        people[key] = client;
        return client;
    };
    /** Sets a planner's own plan; a null plan also ends their trial. */
    const setPlan = (key, plan, status = 'active') =>
        q(
            `UPDATE users SET plan = $2, subscription_status = $3, trial_ends_at = NOW() - INTERVAL '1 day' WHERE id = $1;`,
            [ids[key], plan, plan ? status : null]
        );
    const invite = async (from, to) => {
        const response = await people[from].post('/agency/invites', { email: `${to}@example.com` });
        const row = await one(
            `SELECT token FROM agency_invites WHERE invited_email = $1 AND accepted_at IS NULL ORDER BY created_at DESC LIMIT 1;`,
            [`${to}@example.com`]
        );
        return { response, token: row?.token };
    };
    const join = (key, token) => people[key].post(`/agency/join/${token}/accept`, {});
    const memberCount = async () =>
        (await one(`SELECT count(*)::int AS n FROM agency_members WHERE agency_id = $1;`, [ids.agency])).n;
    const flash = async (key, path = '/agency') => textOf((await people[key].get(path)).body);

    before(async () => {
        app = await startTestApp(STRIPE_ENV);
        email = await import('../../src/services/email.js');
        email.setEmailTransport(async (message) => {
            outbox.push(message);
        });
        for (const [key, name] of [
            ['ada', 'Ada Admin'],
            ['ben', 'Ben'],
            ['cal', 'Cal'],
            ['dee', 'Dee'],
            ['eve', 'Eve'],
            ['fay', 'Fay'],
            ['gus', 'Gus'],
            ['pia', 'Pia Pro'],
            ['zed', 'Zed']
        ]) {
            await registerPlanner(key, name);
        }
        await setPlan('ada', 'agency');
        await setPlan('zed', 'agency');
        await setPlan('pia', 'professional');
        for (const key of ['ben', 'cal', 'dee', 'eve', 'fay', 'gus']) await setPlan(key, null);
        people.cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        // Ben has a client wedding of his own, with a lead and logged time (while his trial runs).
        await q(`UPDATE users SET trial_ends_at = NOW() + INTERVAL '1 day' WHERE id = $1;`, [ids.ben]);
        await people.ben.post('/planner/weddings', { name: 'Bens Secret Wedding', wedding_date: '2027-09-09' });
        await people.ben.post('/leads', { name: 'Bens Secret Lead', stage: 'inquiry' });
        await people.ben.post('/time', {
            wedding_id: (await one(`SELECT id FROM weddings WHERE name = 'Bens Secret Wedding';`)).id,
            worked_on: '2027-01-02',
            hours: '1.5',
            note: 'Bens Secret hours'
        });
        await setPlan('ben', null);
    });
    after(async () => {
        await email?.settleEmails();
        email?.setEmailTransport(null);
        await app?.close();
    });

    it('is an Agency feature: Professional planners and couples cannot start a company', async () => {
        const page = await flash('pia');
        assert.match(page, /Planning companies are part of the Agency plan/);
        assert.doesNotMatch(page, /Start the company/);
        const tried = await people.pia.post('/agency', { name: 'Pia & Co' });
        assert.equal(tried.location, '/billing');
        assert.match(await flash('pia', '/billing'), /Planning companies are part of the Agency plan/);
        assert.equal((await people.cora.get('/agency')).status, 404, 'couples have no company page');
        assert.equal((await people.cora.post('/agency', { name: 'Cora Co' })).status, 404);
        assert.equal((await one(`SELECT count(*)::int AS n FROM agencies;`)).n, 0);
    });

    it('starts one company with its administrator, and checks the name', async () => {
        const blank = await people.ada.post('/agency', { name: '   ' });
        assert.equal(blank.status, 400);
        assert.match(textOf(blank.body), /Name: This field is required/);
        const long = await people.ada.post('/agency', { name: 'x'.repeat(121) });
        assert.equal(long.status, 400);
        assert.match(long.body, /value="x{121}"/, 'what was typed stays in the form');

        const made = await people.ada.post('/agency', { name: 'Bloom & <b>Co</b>' });
        assert.equal(made.location, '/agency');
        const page = (await people.ada.get('/agency')).body;
        assert.match(page, /Bloom &amp; &lt;b&gt;Co&lt;\/b&gt;/, 'the name is escaped');
        assert.match(textOf(page), /You are its administrator/);
        assert.match(textOf(page), /1 of 5/);
        assert.match(textOf(page), /never your individual leads or time entries/i);
        ids.agency = (await one(`SELECT agency_id FROM agency_members WHERE user_id = $1;`, [ids.ada])).agency_id;

        await people.ada.post('/agency', { name: 'Second' });
        assert.match(await flash('ada'), /already in a planning company/);
        assert.equal((await one(`SELECT count(*)::int AS n FROM agencies;`)).n, 1);

        await people.ada.post('/agency/name', { name: 'Bloom & Co' });
        assert.equal((await one(`SELECT name FROM agencies WHERE id = $1;`, [ids.agency])).name, 'Bloom & Co');
    });

    it('invites by email: the email tells the planner what the administrator will see', async () => {
        const self = await people.ada.post('/agency/invites', { email: 'ADA@example.com' });
        assert.equal(self.status, 400);
        const bad = await people.ada.post('/agency/invites', { email: 'not-an-email' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /value="not-an-email"/);

        outbox.length = 0;
        const { response, token } = await invite('ada', 'ben');
        assert.equal(response.location, '/agency');
        await email.settleEmails();
        const sent = outbox.find((m) => m.to === 'ben@example.com');
        assert.ok(sent, 'Ben got an email');
        assert.match(sent.subject, /Bloom & Co/);
        assert.ok(sent.text.includes(`http://planner.test/agency/join/${token}`));
        assert.match(sent.text, /never your individual leads or time entries/i);
        assert.equal((await one(`SELECT count(*)::int AS n FROM email_log WHERE to_email = 'ben@example.com';`)).n, 1);

        // The administrator sees the pending invite with its link.
        assert.ok((await people.ada.get('/agency')).body.includes(`/agency/join/${token}`));
        ids.benToken = token;
    });

    it('lets only the invited planner join, once, and their plan then comes from the company', async () => {
        // Ben's own trial has ended: planner features are read-only for him.
        assert.equal((await people.ben.post('/leads', { name: 'X' })).location, '/billing');

        // Someone else with the link sees the company, but cannot join.
        const other = await people.cal.get(`/agency/join/${ids.benToken}`);
        assert.equal(other.status, 200);
        assert.match(other.headers.get('x-robots-tag'), /noindex/);
        assert.match(textOf(other.body), /only works for ben@example\.com|ben@example\.com/);
        await join('cal', ids.benToken);
        assert.equal((await one(`SELECT count(*)::int AS n FROM agency_members WHERE user_id = $1;`, [ids.cal])).n, 0);

        // A couple account is told to become a planner first.
        await people.ada.post('/agency/invites', { email: 'cora@example.com' });
        const coraToken = (await one(`SELECT token FROM agency_invites WHERE invited_email = 'cora@example.com';`))
            .token;
        assert.match(
            textOf((await people.cora.get(`/agency/join/${coraToken}`)).body),
            /Only planner accounts can join/
        );
        await join('cora', coraToken);
        assert.equal(
            (
                await one(
                    `SELECT count(*)::int AS n FROM agency_members WHERE user_id = (SELECT id FROM users WHERE email = 'cora@example.com');`
                )
            ).n,
            0
        );

        // Ben sees what joining means, then joins.
        const page = textOf((await people.ben.get(`/agency/join/${ids.benToken}`)).body);
        assert.match(page, /Bloom & Co/);
        assert.match(page, /sees your totals: revenue, sales pipeline and hours/);
        const joined = await join('ben', ids.benToken);
        assert.equal(joined.location, '/agency');
        assert.match(await flash('ben'), /Welcome to Bloom & Co/);
        assert.equal(await memberCount(), 2);

        // The company's Agency plan now covers him.
        assert.match(textOf((await people.ben.get('/billing')).body), /Your company, Bloom & Co, covers you/);
        assert.equal((await people.ben.get('/leads')).status, 200);
        assert.equal((await people.ben.post('/leads', { name: 'Covered', stage: 'inquiry' })).location, '/leads');

        // The link is used up.
        const again = await join('ben', ids.benToken);
        assert.equal(again.location, `/agency/join/${ids.benToken}`);
        assert.equal(await memberCount(), 2);
    });

    it('gives the company no access to a planner’s weddings, leads or time', async () => {
        const adaPages = ['/planner', '/leads', '/time', '/business', '/calendar', '/search?q=Secret', '/agency'];
        for (const path of adaPages) {
            assert.doesNotMatch((await people.ada.get(path)).body, /Bens Secret/, path);
        }
        const benWedding = (await one(`SELECT id FROM weddings WHERE name = 'Bens Secret Wedding';`)).id;
        await people.ada.post('/wedding/switch', { wedding_id: benWedding, return_to: '/' });
        assert.doesNotMatch((await people.ada.get('/guests')).body, /Bens Secret/);
        assert.equal(
            (await one(`SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id = $1;`, [benWedding])).n,
            1,
            'only Ben is in his wedding'
        );
    });

    it('refuses an expired invite and a malformed token', async () => {
        const { token } = await invite('ada', 'cal');
        await q(`UPDATE agency_invites SET expires_at = NOW() - INTERVAL '1 minute' WHERE token = $1;`, [token]);
        assert.match(textOf((await people.cal.get(`/agency/join/${token}`)).body), /expired or was already used/);
        await join('cal', token);
        assert.equal((await one(`SELECT count(*)::int AS n FROM agency_members WHERE user_id = $1;`, [ids.cal])).n, 0);
        assert.equal((await people.cal.get('/agency/join/not-a-token')).status, 404);
        assert.equal((await people.cal.get(`/agency/join/${'A'.repeat(43)}`)).status, 404);
    });

    it('stops at five planners, also when two accept at the same moment', async () => {
        for (const key of ['dee', 'eve'])
            assert.equal((await join(key, (await invite('ada', key)).token)).location, '/agency');
        assert.equal(await memberCount(), 4);
        const fayToken = (await invite('ada', 'fay')).token;
        const gusToken = (await invite('ada', 'gus')).token;
        const results = await Promise.all([join('fay', fayToken), join('gus', gusToken)]);
        assert.equal(await memberCount(), 5, 'exactly one of the two got the last seat');
        const loser = results.findIndex((r) => r.location !== '/agency');
        assert.notEqual(loser, -1);
        const loserKey = loser === 0 ? 'fay' : 'gus';
        assert.match(await flash(loserKey, `/agency/join/${loser === 0 ? fayToken : gusToken}`), /All 5 places/);
        ids.fifth = loser === 0 ? 'gus' : 'fay';

        const full = await people.ada.post('/agency/invites', { email: 'more@example.com' });
        assert.equal(full.status, 400);
        assert.match(textOf(full.body), /All 5 places in the company are taken/);
    });

    it('keeps administration to the administrator, and to their own company', async () => {
        const name = async () => (await one(`SELECT name FROM agencies WHERE id = $1;`, [ids.agency])).name;
        const pendingId = (
            await one(`SELECT id FROM agency_invites WHERE agency_id = $1 AND accepted_at IS NULL LIMIT 1;`, [
                ids.agency
            ])
        ).id;
        // A planner in the company.
        assert.equal((await people.dee.post('/agency/name', { name: 'Hijacked' })).location, '/agency');
        assert.equal(await name(), 'Bloom & Co');
        await people.dee.post('/agency/invites', { email: 'x@example.com' });
        await people.dee.post(`/agency/members/${ids.eve}/delete`, {});
        await people.dee.post(`/agency/invites/${pendingId}/delete`, {});
        assert.equal(await memberCount(), 5);
        assert.ok(await one(`SELECT 1 FROM agency_invites WHERE id = $1;`, [pendingId]));
        assert.doesNotMatch(
            (await people.dee.get('/agency')).body,
            /\/agency\/join\//,
            'planners never see invite links'
        );

        // Another company's administrator, with this company's ids.
        await people.zed.post('/agency', { name: 'Zed Events' });
        assert.equal((await people.zed.post(`/agency/members/${ids.eve}/delete`, {})).status, 404);
        assert.equal((await people.zed.post(`/agency/invites/${pendingId}/delete`, {})).status, 404);
        assert.equal((await people.zed.post('/agency/members/not-a-uuid/delete', {})).status, 404);
        assert.equal(await memberCount(), 5);
        assert.doesNotMatch((await people.zed.get('/agency')).body, /Bloom|eve@example/);

        // A person already in a company cannot join a second one.
        await people.ada.post(`/agency/members/${ids[ids.fifth]}/delete`, {});
        const { token } = await invite('ada', 'zed');
        await join('zed', token);
        assert.match(await flash('zed', `/agency/join/${token}`), /already in a planning company/);
        assert.equal((await one(`SELECT role FROM agency_members WHERE user_id = $1;`, [ids.zed])).role, 'admin');

        // The administrator cannot be removed, and cannot leave.
        assert.equal((await people.ada.post(`/agency/members/${ids.ada}/delete`, {})).status, 404);
        await people.ada.post('/agency/leave', {});
        assert.match(await flash('ada'), /administrator cannot leave/);
        assert.equal(await memberCount(), 4);
    });

    it('drops the company’s cover at once when a planner is removed or leaves', async () => {
        await people.ada.post(`/agency/members/${ids.ben}/delete`, {});
        assert.equal(
            (await people.ben.post('/leads', { name: 'Y' })).location,
            '/billing',
            'back to his own lapsed plan'
        );
        assert.match(textOf((await people.ben.get('/agency')).body), /Start a planning company/);
        assert.ok(await one(`SELECT 1 FROM weddings WHERE name = 'Bens Secret Wedding';`), 'his wedding stays');
        assert.ok(await one(`SELECT 1 FROM leads WHERE name = 'Bens Secret Lead';`), 'his leads stay');
        assert.ok(await one(`SELECT 1 FROM time_entries WHERE note = 'Bens Secret hours';`), 'his time stays');

        await people.dee.post('/agency/leave', {});
        assert.match(await flash('dee'), /You left the company/);
        assert.equal((await people.dee.post('/leads', { name: 'Z', stage: 'inquiry' })).location, '/billing');
    });

    it('stops covering the team when the administrator’s Agency plan ends; leaving still works', async () => {
        await q(`UPDATE users SET subscription_status = 'canceled' WHERE id = $1;`, [ids.ada]);
        assert.equal((await people.eve.post('/leads', { name: 'Z', stage: 'inquiry' })).location, '/billing');
        assert.match(textOf((await people.eve.get('/agency')).body), /is not active, so it does not cover you/);
        assert.equal((await people.ada.post('/agency/invites', { email: 'late@example.com' })).location, '/billing');
        await people.eve.post('/agency/leave', {});
        assert.match(await flash('eve'), /You left the company/);
        await q(`UPDATE users SET subscription_status = 'active' WHERE id = $1;`, [ids.ada]);
    });

    it('shows the company pages in every language', async () => {
        const { token } = await invite('ada', 'cal');
        for (const [language, heading] of [
            ['es', /empresa/i],
            ['fr', /entreprise/i],
            ['pt', /empresa/i]
        ]) {
            await people.ada.post('/language', { language, return_to: '/agency' });
            const page = await people.ada.get('/agency');
            assert.equal(page.status, 200, language);
            assert.match(textOf(page.body), heading, language);
            await people.cal.post('/language', { language, return_to: '/agency' });
            assert.equal((await people.cal.get(`/agency/join/${token}`)).status, 200, language);
        }
        await people.ada.post('/language', { language: 'en', return_to: '/agency' });
        await people.cal.post('/language', { language: 'en', return_to: '/agency' });
    });
});
