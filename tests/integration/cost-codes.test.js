import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';

// REQ-095: cost codes. Services with their own hourly rate, personal or the company's (written by
// its administrator only), picked when time is logged. An entry keeps a copy of the code's name and
// rate, so later changes never move past totals, and the per-wedding hourly rate is left alone.

const PASSWORD = 'correct horse battery';
// Billing on, so the Agency plan gates company features (without it nobody is limited).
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

describe('cost codes for time tracking', { skip: skipWithoutDb }, () => {
    let app;
    const people = {};
    const ids = {};
    const day = `${todayIso().slice(0, 7)}-01`;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const codeNamed = async (name) => (await one(`SELECT id FROM cost_codes WHERE name = $1;`, [name]))?.id;
    const entryNoted = (note) =>
        one(`SELECT cost_code_id, cost_code_name, rate::float AS rate FROM time_entries WHERE note = $1;`, [note]);
    const codeCount = async () => (await one(`SELECT count(*)::int AS n FROM cost_codes;`)).n;

    const registerPlanner = async (key, name) => {
        const client = new TestClient(app.baseUrl);
        await client.get('/register?as=planner');
        await client.post('/register', {
            as: 'planner',
            name,
            email: `${key}@example.com`,
            business_name: '',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        await client.get('/planner');
        ids[key] = (await one(`SELECT id FROM users WHERE email = $1;`, [`${key}@example.com`])).id;
        people[key] = client;
    };
    const setPlan = (key, plan, status = 'active') =>
        q(
            `UPDATE users SET plan = $2, subscription_status = $3, trial_ends_at = NOW() - INTERVAL '1 day' WHERE id = $1;`,
            [ids[key], plan, plan ? status : null]
        );
    const joinCompany = async (admin, key) => {
        await people[admin].post('/agency/invites', { email: `${key}@example.com` });
        const { token } = await one(`SELECT token FROM agency_invites WHERE invited_email = $1;`, [
            `${key}@example.com`
        ]);
        const joined = await people[key].post(`/agency/join/${token}/accept`, {});
        assert.equal(joined.location, '/agency', `${key} joined`);
    };
    const addWedding = async (key, name) => {
        await people[key].post('/planner/weddings', { name });
        ids[name] = (await one(`SELECT id FROM weddings WHERE name = $1;`, [name])).id;
    };
    const log = (key, wedding, note, costCodeId = '', hours = '2') =>
        people[key].post('/time', { wedding_id: ids[wedding], worked_on: day, hours, cost_code_id: costCodeId, note });
    const timePage = async (key) => textOf((await people[key].get('/time?month=all')).body);

    before(async () => {
        app = await startTestApp(STRIPE_ENV);
        for (const [key, name] of [
            ['ada', 'Ada Admin'],
            ['ben', 'Ben'],
            ['kim', 'Kim Other Admin'],
            ['zed', 'Zed']
        ]) {
            await registerPlanner(key, name);
        }
        await setPlan('ada', 'agency');
        await setPlan('kim', 'agency');
        await setPlan('zed', 'professional');
        await people.ada.post('/agency', { name: 'Ada Weddings' });
        await people.kim.post('/agency', { name: 'Kim Events' });
        await joinCompany('ada', 'ben');
        await setPlan('ben', null); // covered by Ada's company from now on
        await addWedding('ben', 'Bens Wedding');
        await addWedding('zed', 'Zeds Wedding');
    });
    after(() => app?.close());

    it('a planner adds personal codes; a wrong name or rate is shown again with what was typed', async () => {
        const saved = await people.ben.post('/time/codes', { name: 'Consultation', rate: '75' });
        assert.equal(saved.status, 302);
        await people.ben.post('/time/codes', { name: 'Day-of coordination', rate: '120,50' });
        assert.equal(
            (await one(`SELECT rate::float AS r FROM cost_codes WHERE name = 'Day-of coordination';`)).r,
            120.5
        );

        const taken = await people.ben.post('/time/codes', { name: 'CONSULTATION', rate: '80' });
        assert.equal(taken.status, 400, 'the same name, in any case');
        assert.match(taken.body, /There is already a service with this name/);
        assert.match(taken.body, /name="name"[^>]*value="CONSULTATION"[^>]*aria-invalid="true"/);
        for (const [name, rate] of [
            ['', '50'],
            ['Calls', 'lots'],
            ['Calls', '-5'],
            ['Calls', ''],
            ['x'.repeat(81), '50']
        ]) {
            const bad = await people.ben.post('/time/codes', { name, rate });
            assert.equal(bad.status, 400, `${name.length} chars, ${rate}`);
        }
        assert.equal(await codeNamed('Calls'), undefined);
    });

    it('the company administrator writes company codes; its planners pick them but cannot change them', async () => {
        assert.equal((await people.ada.post('/agency/codes', { name: 'Full planning', rate: '100' })).status, 302);
        const company = await codeNamed('Full planning');
        assert.ok(company);
        assert.equal(
            (
                await one(`SELECT agency_id IS NOT NULL AND user_id IS NULL AS ok FROM cost_codes WHERE id = $1;`, [
                    company
                ])
            ).ok,
            true,
            'owned by the company, not by Ada'
        );

        const before = await codeCount();
        const refused = await people.ben.post('/agency/codes', { name: 'Bens company code', rate: '1' });
        assert.equal(refused.status, 302);
        assert.equal(refused.location, '/agency');
        assert.equal(
            (await people.ben.post(`/agency/codes/${company}/edit`, { name: 'Cheap', rate: '1' })).location,
            '/agency'
        );
        assert.equal((await people.ben.post(`/agency/codes/${company}/delete`, {})).location, '/agency');
        // The personal routes never reach a company code, for the administrator either.
        assert.equal((await people.ben.post(`/time/codes/${company}/edit`, { name: 'Cheap', rate: '1' })).status, 404);
        assert.equal((await people.ada.post(`/time/codes/${company}/delete`, {})).status, 404);
        assert.equal(await codeCount(), before);
        assert.equal((await one(`SELECT rate::float AS r FROM cost_codes WHERE id = $1;`, [company])).r, 100);

        const benPage = (await people.ben.get('/time')).body;
        assert.match(textOf(benPage), /Services from Ada Weddings/);
        assert.match(textOf(benPage), /Set by your company’s administrator/);
        assert.doesNotMatch(benPage, new RegExp(`/agency/codes/${company}/edit`), 'no edit form for a planner');
        assert.match((await people.ada.get('/time')).body, new RegExp(`/agency/codes/${company}/edit`));
    });

    it('logging time with a code copies its name and rate; totals use it, else the wedding rate', async () => {
        const company = await codeNamed('Full planning');
        const personal = await codeNamed('Consultation');
        const page = (await people.ben.get('/time')).body;
        const select = page.match(/<select id="cost_code_id"[\s\S]*?<\/select>/)[0];
        assert.match(select, new RegExp(`<optgroup label="Ada Weddings">\\s*<option value="${company}"`));
        assert.match(select, new RegExp(`value="${personal}"[^>]*>Consultation · \\$75\\.00 / hour`));

        assert.equal((await log('ben', 'Bens Wedding', 'Planning session', company)).status, 302);
        assert.equal((await log('ben', 'Bens Wedding', 'Client call', personal, '1:30')).status, 302);
        assert.equal((await log('ben', 'Bens Wedding', 'Plain hours', '', '1')).status, 302);
        assert.deepEqual(await entryNoted('Planning session'), {
            cost_code_id: company,
            cost_code_name: 'Full planning',
            rate: 100
        });
        assert.deepEqual(await entryNoted('Plain hours'), { cost_code_id: null, cost_code_name: null, rate: null });

        // No wedding rate yet: the plain hour is left out of the amount, and said so.
        let text = await timePage('ben');
        assert.match(text, /Bens Wedding 4h 30m — \$312\.50 \(1h 00m without a rate\)/);
        assert.match(text, /Full planning · \$100\.00 \/ hour/, 'the entry shows its service');
        const rated = await people.ben.post('/time/rates', { wedding_id: ids['Bens Wedding'], rate: '40' });
        assert.equal(rated.status, 302, rated.body);
        text = await timePage('ben');
        assert.match(text, /Bens Wedding 4h 30m \$40\.00 \/ hour \$352\.50/, '200 + 112.50 + 40');
    });

    it('changing or deleting a code changes neither past entries nor the wedding rate', async () => {
        const company = await codeNamed('Full planning');
        const personal = await codeNamed('Consultation');
        assert.equal(
            (await people.ada.post(`/agency/codes/${company}/edit`, { name: 'Full planning', rate: '150' })).status,
            302
        );
        assert.equal(
            (await people.ben.post(`/time/codes/${personal}/edit`, { name: 'Consult', rate: '90' })).status,
            302
        );
        assert.deepEqual(await entryNoted('Planning session'), {
            cost_code_id: company,
            cost_code_name: 'Full planning',
            rate: 100
        });
        assert.equal((await entryNoted('Client call')).cost_code_name, 'Consultation');
        const weddingRate = await one(`SELECT rate::float AS r FROM time_rates WHERE wedding_id = $1;`, [
            ids['Bens Wedding']
        ]);
        assert.equal(weddingRate.r, 40);
        assert.match(await timePage('ben'), /\$352\.50/, 'past totals did not move');

        // New time takes the new rate.
        await log('ben', 'Bens Wedding', 'Second session', company, '1');
        assert.equal((await entryNoted('Second session')).rate, 150);

        assert.equal((await people.ben.post(`/time/codes/${personal}/delete`, {})).status, 302);
        assert.equal(await codeNamed('Consult'), undefined);
        assert.deepEqual(await entryNoted('Client call'), {
            cost_code_id: null,
            cost_code_name: 'Consultation',
            rate: 75
        });
        assert.match(await timePage('ben'), /\$502\.50/, '352.50 + 150, nothing lost with the code');
    });

    it('nobody else can see, pick, change or delete a planner’s or a company’s codes', async () => {
        await people.ben.post('/time/codes', { name: 'Bens secret service', rate: '64' });
        const bens = await codeNamed('Bens secret service');
        const company = await codeNamed('Full planning');
        assert.doesNotMatch(await timePage('zed'), /Bens secret service|Full planning|Ada Weddings/);

        for (const code of [bens, company]) {
            const picked = await log('zed', 'Zeds Wedding', `Zed with ${code}`, code);
            assert.equal(picked.status, 400, 'a code that is not theirs');
            assert.equal(await entryNoted(`Zed with ${code}`), undefined);
        }
        assert.equal((await people.zed.post(`/time/codes/${bens}/edit`, { name: 'Taken', rate: '1' })).status, 404);
        assert.equal((await people.zed.post(`/time/codes/${bens}/delete`, {})).status, 404);
        // Zed has no Agency plan and no company: refused either way, nothing written.
        assert.equal((await people.zed.post('/agency/codes', { name: 'Zed company', rate: '1' })).status, 302);
        assert.equal(await codeNamed('Zed company'), undefined);
        // Another company's administrator reaches only their own company's codes.
        assert.equal(
            (await people.kim.post(`/agency/codes/${company}/edit`, { name: 'Taken', rate: '1' })).status,
            404
        );
        assert.equal((await people.kim.post(`/agency/codes/${company}/delete`, {})).status, 404);
        assert.doesNotMatch(await timePage('kim'), /Full planning/);
        assert.equal((await one(`SELECT rate::float AS r FROM cost_codes WHERE id = $1;`, [company])).r, 150);
        assert.ok(await codeNamed('Bens secret service'));
        assert.equal((await people.ben.post('/time/codes/not-an-id/edit', { name: 'x', rate: '1' })).status, 404);
    });

    it('a planner who leaves the company can no longer pick its codes; past time keeps its rate', async () => {
        const company = await codeNamed('Full planning');
        await setPlan('ben', 'professional');
        await people.ben.post('/agency/leave', {});
        assert.doesNotMatch((await people.ben.get('/time')).body, new RegExp(`value="${company}"`));
        assert.equal((await log('ben', 'Bens Wedding', 'After leaving', company)).status, 400);
        assert.equal((await entryNoted('Planning session')).rate, 100);
        assert.match(await timePage('ben'), /Full planning · \$100\.00 \/ hour/);
    });

    it('company codes cannot be added once the Agency plan has ended', async () => {
        await setPlan('ada', 'agency', 'canceled');
        const before = await codeCount();
        const refused = await people.ada.post('/agency/codes', { name: 'Lapsed code', rate: '10' });
        assert.notEqual(refused.status, 200);
        assert.equal(await codeCount(), before);
    });
});
