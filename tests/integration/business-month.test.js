import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';
import { shiftMonth } from '../../src/utils/business.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

/** YYYY-MM-DD `days` after (or before) a YYYY-MM-DD date, in UTC so no time zone shifts it. */
const plusDays = (iso, days) => {
    const date = new Date(`${iso}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
};

const registerPlanner = async (baseUrl, name, email) => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    const password = 'correct horse battery';
    await client.post('/register', { as: 'planner', name, email, password, confirm_password: password });
    await client.get('/planner');
    return client;
};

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

/** The drill-down's text, or '' when the page has none. */
const drillOf = (html) => {
    const start = html.indexOf('id="month-detail"');
    if (start === -1) return '';
    return textOf(html.slice(start, html.indexOf('</section>', start)));
};

describe('business view month drill-down (CLD-084)', { skip: skipWithoutDb }, () => {
    let app;
    let pia;
    let quinn;
    let piaId;
    let quinnId;
    const today = todayIso();
    const thisMonth = today.slice(0, 7);
    const lastMonth = shiftMonth(thisMonth, -1);
    const lastMonthEnd = plusDays(`${thisMonth}-01`, -1);
    const ahead = shiftMonth(thisMonth, 2);
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const idOf = async (email) => (await one(`SELECT id FROM users WHERE email = $1;`, [email])).id;
    const wedding = async (ownerId, name, date, { archived = false, members = [] } = {}) => {
        const { id } = await one(
            `INSERT INTO weddings (name, wedding_date, planner_managed, archived_at)
             VALUES ($1, $2, true, CASE WHEN $3 THEN now() END) RETURNING id;`,
            [name, date, archived]
        );
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'owner');`, [id, ownerId]);
        for (const [userId, role, vendorId = null] of members)
            await q(`INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) VALUES ($1, $2, $3, $4);`, [
                id,
                userId,
                role,
                vendorId
            ]);
        return id;
    };
    const logTime = (weddingId, userId, on, minutes) =>
        q(`INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes) VALUES ($1, $2, $3, $4);`, [
            weddingId,
            userId,
            on,
            minutes
        ]);

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        quinn = await registerPlanner(app.baseUrl, 'Quinn', 'quinn@example.com');
        piaId = await idOf('pia@example.com');
        quinnId = await idOf('quinn@example.com');

        // Pia's current weddings: one two months ahead (Quinn helps on it), one undated, one on the
        // first of this month and one on the last day of last month.
        const ada = await wedding(piaId, 'Ada and Ben', `${ahead}-10`, { members: [[quinnId, 'editor']] });
        const undated = await wedding(piaId, 'Undated Couple', null);
        const cleo = await wedding(piaId, 'Cleo First', `${thisMonth}-01`);
        await wedding(piaId, 'Dee Last', lastMonthEnd);
        // Not Pia's workload: an archived wedding, and one where she is only a vendor.
        await wedding(piaId, 'Archived Pair', `${thisMonth}-15`, { archived: true });
        const gig = await wedding(quinnId, 'Vendor Gig', `${thisMonth}-20`);
        const vendor = await one(
            `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Pia Plans', 'Planner', 'Booked') RETURNING id;`,
            [gig]
        );
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) VALUES ($1, $2, 'vendor', $3);`, [
            gig,
            piaId,
            vendor.id
        ]);

        // History: 10h on Ada last month (on its last day) and 10h each on Ada and the undated
        // couple the month before: 30h over 3 wedding-months, 10h per wedding a month.
        await logTime(ada, piaId, lastMonthEnd, 600);
        await logTime(ada, piaId, `${shiftMonth(thisMonth, -2)}-15`, 600);
        await logTime(undated, piaId, `${shiftMonth(thisMonth, -2)}-15`, 600);
        // Too long ago to count in the average.
        await logTime(cleo, piaId, `${shiftMonth(thisMonth, -4)}-15`, 1440);
        // This month: 1h 30m on the first day.
        await logTime(ada, piaId, `${thisMonth}-01`, 90);
        await q(`INSERT INTO time_rates (user_id, wedding_id, rate) VALUES ($1, $2, 40);`, [piaId, ada]);
        // Quinn's own time on the wedding they share.
        await logTime(ada, quinnId, `${thisMonth}-01`, 300);
    });
    after(() => app?.close());

    it('every month row is a plain link that opens its drill-down, nothing open at first', async () => {
        const page = await pia.get('/business');
        assert.equal(page.status, 200);
        assert.equal(drillOf(page.body), '');
        assert.match(page.body, new RegExp(`href="/business\\?month=${lastMonth}#month-detail" aria-expanded="false"`));
        assert.match(page.body, new RegExp(`href="/business\\?month=${ahead}#month-detail" aria-expanded="false"`));
    });

    it('this month: hours against the default hours, by wedding, and room for more work', async () => {
        const page = await pia.get(`/business?month=${thisMonth}`);
        assert.equal(page.status, 200);
        assert.match(page.body, new RegExp(`href="/business" aria-expanded="true"`), 'the open month closes');
        const drill = drillOf(page.body);
        assert.match(drill, /You logged 1h 30m of your 120h 00m \(1%\)\. 118h 30m left\./);
        assert.match(drill, /default of 120 hours a month/);
        assert.match(drill, /Ada and Ben 1h 30m \$60\.00/, 'at the rate of 40 an hour');
        assert.doesNotMatch(drill, /5h 00m/, 'Quinn’s time on the shared wedding is not Pia’s');
        assert.match(drill, /Weddings in .* Cleo First/);
        assert.doesNotMatch(drill, /Archived Pair|Vendor Gig|Dee Last/);
        // Ada (ahead), the undated couple and Cleo (1st of the month) are still to come; Dee is over.
        assert.match(drill, /still to come in .*? 3, 1 of them without a date/);
        assert.match(drill, /30h 00m over 3 wedding-months .*: 10h 00m per wedding a month/);
        assert.match(drill, /3 × 10h 00m = 30h 00m, 25% of your hours\./);
        assert.match(drill, /Yes\. You have room for about 9 more weddings before you reach your hours\./);
        const at = page.body.indexOf('id="month-detail"');
        assert.ok(at < page.body.indexOf('business-pipeline-heading'), 'opens under its row in the money table');
    });

    it('last month: only its own days, and no bandwidth answer for the past', async () => {
        const drill = drillOf((await pia.get(`/business?month=${lastMonth}`)).body);
        assert.match(drill, /You logged 10h 00m of your 120h 00m \(8%\)/, 'the last day counts, the 1st does not');
        assert.match(drill, /Dee Last/);
        assert.doesNotMatch(drill, /Cleo First/);
        assert.match(drill, /answered for this month and the months ahead/);
        assert.doesNotMatch(drill, /room for about/);
    });

    it('a month ahead opens under its row in the weddings table', async () => {
        const page = await pia.get(`/business?month=${ahead}`);
        const drill = drillOf(page.body);
        assert.match(drill, /No time logged in/);
        assert.match(drill, /Weddings in .* Ada and Ben/);
        assert.match(drill, /still to come in .*? 2, 1 of them without a date/);
        assert.match(drill, /2 × 10h 00m = 20h 00m, 17% of your hours\./);
        assert.ok(page.body.indexOf('id="month-detail"') > page.body.indexOf('business-capacity-heading'));
    });

    it('a month the page does not show, or not a month, opens nothing', async () => {
        for (const month of [shiftMonth(thisMonth, -12), shiftMonth(thisMonth, 12), '2026-13', 'x', '../time']) {
            const page = await pia.get(`/business?month=${encodeURIComponent(month)}`);
            assert.equal(page.status, 200, month);
            assert.equal(drillOf(page.body), '', month);
        }
    });

    it('the planner’s own hours a month from Settings change the answer, and are checked', async () => {
        const saved = await pia.post('/settings/business', { business_name: 'Pia Plans', monthly_hours: '40' });
        assert.equal(saved.status, 302);
        let drill = drillOf((await pia.get(`/business?month=${thisMonth}`)).body);
        assert.match(drill, /40 \(from your Settings\)/);
        assert.match(drill, /Only just\. You are expected to use 75% of your hours\./);
        assert.doesNotMatch(drill, /default of/);

        await pia.post('/settings/business', { business_name: 'Pia Plans', monthly_hours: '20' });
        drill = drillOf((await pia.get(`/business?month=${thisMonth}`)).body);
        assert.match(
            drill,
            /No\. You are expected to need 10h 00m more than you have, the work of about 1 more planner\./
        );

        const refused = await pia.post('/settings/business', { business_name: 'Pia Plans', monthly_hours: '745' });
        assert.equal(refused.status, 400);
        assert.match(refused.body, /value="745"/, 'the value typed stays');
        assert.match(refused.body, /id="monthly_hours"[^>]*aria-invalid="true"/);
        assert.equal((await one(`SELECT monthly_hours FROM users WHERE id = $1;`, [piaId])).monthly_hours, 20);

        await pia.post('/settings/business', { business_name: 'Pia Plans', monthly_hours: '' });
        assert.equal((await one(`SELECT monthly_hours FROM users WHERE id = $1;`, [piaId])).monthly_hours, null);
    });

    it('another planner on a shared wedding sees only their own hours and weddings', async () => {
        const drill = drillOf((await quinn.get(`/business?month=${thisMonth}`)).body);
        assert.match(drill, /You logged 5h 00m of your/);
        assert.doesNotMatch(drill, /1h 30m|Undated Couple|Cleo First/);
        assert.match(drill, /Not enough to go on yet/, 'Quinn has no history of their own');
    });

    it('time priced by a cost code counts in the value; time with no price is named', async () => {
        const ada = (await one(`SELECT id FROM weddings WHERE name = 'Ada and Ben';`)).id;
        await q(
            `INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes, cost_code_name, rate)
             VALUES ($1, $2, $3, 60, 'Design', 50);`,
            [ada, quinnId, `${thisMonth}-01`]
        );
        const drill = drillOf((await quinn.get(`/business?month=${thisMonth}`)).body);
        assert.match(drill, /You logged 6h 00m of your/);
        assert.match(drill, /Your hours at your rates \$50\.00/);
        assert.match(drill, /5h 00m of this time has no hourly rate/);
    });

    it('an agency administrator sees none of a member planner’s detail (decision D2)', async () => {
        const ann = await registerPlanner(app.baseUrl, 'Ann', 'ann@example.com');
        const annId = await idOf('ann@example.com');
        const agency = await one(`INSERT INTO agencies (name, created_by) VALUES ('Ann Co', $1) RETURNING id;`, [
            annId
        ]);
        await q(
            `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'admin'), ($1, $3, 'planner');`,
            [agency.id, annId, piaId]
        );
        for (const month of [thisMonth, lastMonth, ahead]) {
            const page = await ann.get(`/business?month=${month}`);
            assert.equal(page.status, 200);
            const text = textOf(page.body);
            assert.doesNotMatch(text, /Ada and Ben|Undated Couple|Cleo First|Dee Last|1h 30m|10h 00m/, month);
        }
        // Pia's own drill-down is unchanged by joining.
        assert.match(drillOf((await pia.get(`/business?month=${thisMonth}`)).body), /You logged 1h 30m/);
    });

    it('couples, signed-out visitors and Solo planners get no drill-down', async () => {
        const cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        assert.equal((await cora.get(`/business?month=${thisMonth}`)).status, 404);
        assert.equal(
            (await cora.post('/settings/business', { business_name: '', monthly_hours: '10' })).status,
            404,
            'a couple cannot set planner hours'
        );
        const visitor = await new TestClient(app.baseUrl).get(`/business?month=${thisMonth}`);
        assert.equal(visitor.status, 302);
        assert.match(visitor.location, /^\/login/);

        // Plans are enforced only when billing is set up.
        const sam = await registerPlanner(app.baseUrl, 'Sam', 'sam@example.com');
        await q(
            `UPDATE users SET plan = 'solo', subscription_status = 'active', trial_ends_at = NOW() - INTERVAL '1 day'
             WHERE email = 'sam@example.com';`
        );
        Object.assign(process.env, STRIPE_ENV);
        try {
            assert.equal((await sam.get(`/business?month=${thisMonth}`)).location, '/billing');
        } finally {
            for (const key of Object.keys(STRIPE_ENV)) delete process.env[key];
        }
    });

    it('reads in every language, with no missing key', async () => {
        for (const lang of ['es', 'fr', 'pt', 'en']) {
            await pia.post('/language', { language: lang, return_to: '/business' });
            for (const month of [thisMonth, lastMonth, ahead]) {
                const page = await pia.get(`/business?month=${month}`);
                assert.notEqual(drillOf(page.body), '', `${lang} ${month}`);
                assert.doesNotMatch(textOf(page.body), /business\.[a-zA-Z.]+|settings\.[a-zA-Z]+/, `${lang} ${month}`);
            }
            const settings = textOf((await pia.get('/settings')).body);
            assert.doesNotMatch(settings, /field\.monthly_hours|settings\.monthlyHours/, lang);
        }
    });
});
