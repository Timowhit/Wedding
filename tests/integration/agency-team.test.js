import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';
import { shiftMonth } from '../../src/utils/business.js';

// CLD-018 release 3 (decision D2): the agency administrator's Team page shows each planner's totals
// and the company's, never a planner's leads, time entries or weddings; planners in a company are
// told so on Leads, Time and Business.

const PASSWORD = 'correct horse battery';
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
const NOTICE = /The company’s administrator sees your totals/;

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

/** The cells of the table row whose header holds `name`, as text. */
const rowOf = (html, name) => {
    const row = [...html.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1]).find((r) => r.includes(name));
    assert.ok(row, `a row for ${name}`);
    return [...row.matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => textOf(m[1]).trim());
};

describe('the agency Team page (Agency plan, D2)', { skip: skipWithoutDb }, () => {
    let app;
    const people = {};
    const ids = {};
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const today = todayIso();
    const nextMonth = `${shiftMonth(today.slice(0, 7), 1)}-15`;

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
        for (const key of members)
            await q(`INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'planner');`, [
                agency,
                ids[key]
            ]);
        return agency;
    };
    const plannerWedding = async (owner, name, date) => {
        const id = (
            await one(
                `INSERT INTO weddings (name, wedding_date, planner_managed) VALUES ($1, $2, TRUE) RETURNING id;`,
                [name, date]
            )
        ).id;
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'owner');`, [id, ids[owner]]);
        return id;
    };

    before(async () => {
        app = await startTestApp(STRIPE_ENV);
        for (const [key, name] of [
            ['ada', 'Ada Admin'],
            ['ben', 'Ben Planner'],
            ['zed', 'Zed Other'],
            ['pia', 'Pia Pro']
        ]) {
            await registerPlanner(key, name);
        }
        await setPlan('ada', 'agency');
        await setPlan('zed', 'agency');
        await setPlan('pia', 'professional');
        await setPlan('ben', null);
        ids.bloom = await company('ada', 'Bloom & Co', ['ben']);
        ids.zedCo = await company('zed', 'Zed Events', []);

        // Ada's wedding this month, shared with Ben as co-planner; invoiced 1,000, 400 collected.
        ids.shared = await plannerWedding('ada', 'Ada Shared Wedding', today);
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role, agency_id) VALUES ($1, $2, 'editor', $3);`, [
            ids.shared,
            ids.ben,
            ids.bloom
        ]);
        const invoice = (
            await one(
                `INSERT INTO invoices (wedding_id, issuer_id, number, title, issued_on, due_on)
                 VALUES ($1, $2, 1, 'Planning', $3, $3::date + 30) RETURNING id;`,
                [ids.shared, ids.ada, today]
            )
        ).id;
        await q(
            `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price) VALUES ($1, 'Fee', 1, 1000);`,
            [invoice]
        );
        await q(
            `INSERT INTO invoice_payments (invoice_id, receipt_no, kind, amount, received_on, method)
             VALUES ($1, 1, 'payment', 400, $2, 'bank');`,
            [invoice, today]
        );

        // Ben's own wedding next month, with an overdue task, his time, an open lead and a booked one.
        ids.bens = await plannerWedding('ben', 'Bens Secret Wedding', nextMonth);
        await q(
            `INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, 'Bens Secret task', $2::date - 3);`,
            [ids.bens, today]
        );
        await q(
            `INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes, note) VALUES ($1, $2, $3, 90, 'Bens Secret hours');`,
            [ids.bens, ids.ben, today]
        );
        await q(
            `INSERT INTO leads (user_id, name, email, stage) VALUES ($1, 'Bens Secret Lead', 'secret-lead@example.com', 'inquiry'),
                                                                  ($1, 'Bens Booked Lead', 'booked-lead@example.com', 'booked');`,
            [ids.ben]
        );
    });
    after(() => app?.close());

    it('shows the administrator each planner’s totals and the company’s, a shared wedding once', async () => {
        const page = await people.ada.get('/agency/team');
        assert.equal(page.status, 200);
        assert.deepEqual(rowOf(page.body, 'Ada Admin'), [
            '1',
            '1',
            '0',
            '0h 00m',
            '$1,000.00',
            '$400.00',
            '$1,000.00',
            '$400.00',
            '$600.00',
            '0',
            '0'
        ]);
        assert.deepEqual(rowOf(page.body, 'Ben Planner'), [
            '1',
            '2',
            '1',
            '1h 30m',
            '$0.00',
            '$0.00',
            '$0.00',
            '$0.00',
            '$0.00',
            '1',
            '1'
        ]);
        assert.deepEqual(rowOf(page.body, '>Company<'), [
            '1',
            '2',
            '1',
            '1h 30m',
            '$1,000.00',
            '$400.00',
            '$1,000.00',
            '$400.00',
            '$600.00',
            '1',
            '1'
        ]);
        assert.match(textOf((await people.ada.get('/agency')).body), /See your team’s workload and totals/);
    });

    it('never shows a planner’s weddings, leads or time entries (D2)', async () => {
        const html = (await people.ada.get('/agency/team')).body;
        for (const secret of [/Bens Secret/, /secret-lead@example\.com/, /Bens Booked Lead/])
            assert.doesNotMatch(html, secret);
    });

    it('a planner’s row matches their own Business page', async () => {
        const business = textOf((await people.ben.get('/business')).body);
        assert.match(business, /You logged 1h 30m in/);
    });

    it('is the administrator’s only: planners, other companies, other plans and couples are kept out', async () => {
        assert.equal((await people.ben.get('/agency/team')).location, '/agency', 'a planner in the company');
        const zed = await people.zed.get('/agency/team');
        assert.equal(zed.status, 200);
        assert.doesNotMatch(zed.body, /Ben Planner|Ada Admin|Bloom/, 'another company sees only its own');
        assert.equal((await people.pia.get('/agency/team')).location, '/billing', 'Professional has no team');
        const couple = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        assert.equal((await couple.get('/agency/team')).status, 404);
    });

    it('stays readable while the administrator’s plan has lapsed', async () => {
        await q(`UPDATE users SET subscription_status = 'canceled' WHERE id = $1;`, [ids.ada]);
        try {
            assert.equal((await people.ada.get('/agency/team')).status, 200);
        } finally {
            await q(`UPDATE users SET subscription_status = 'active' WHERE id = $1;`, [ids.ada]);
        }
    });

    it('tells planners in a company what the administrator sees, on Leads, Time and Business', async () => {
        for (const path of ['/leads', '/time', '/business'])
            assert.match(textOf((await people.ben.get(path)).body), NOTICE, path);
        assert.doesNotMatch(textOf((await people.ada.get('/leads')).body), NOTICE, 'not the administrator');
        assert.doesNotMatch(textOf((await people.pia.get('/leads')).body), NOTICE, 'not outside a company');
    });

    it('works in every language', async () => {
        for (const [language, heading] of [
            ['es', /equipo/],
            ['fr', /équipe/],
            ['pt', /equipe/]
        ]) {
            await people.ada.post('/language', { language, return_to: '/agency/team' });
            const page = await people.ada.get('/agency/team');
            assert.equal(page.status, 200, language);
            assert.match(textOf(page.body), heading, language);
        }
        await people.ada.post('/language', { language: 'en', return_to: '/agency/team' });
    });
});
