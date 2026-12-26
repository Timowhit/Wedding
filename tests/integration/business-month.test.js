import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BUSINESS_MONTHS } from '../../src/constants.js';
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

/** One month dropdown's text (money-YYYY-MM or ahead-YYYY-MM), or '' when the page has none. */
const drillOf = (html, id) => {
    const start = html.indexOf(`id="${id}"`);
    if (start === -1) return '';
    return textOf(html.slice(start, html.indexOf('</details>', start)));
};

/** The ids of the month dropdowns that are open when the page loads. */
const openIds = (html) => [...html.matchAll(/<details class="business__month" id="([^"]+)" open>/g)].map((m) => m[1]);

describe('business view month dropdowns (CLD-084)', { skip: skipWithoutDb }, () => {
    let app;
    let pia;
    let ann;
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

    it('every month is a dropdown that opens in place, with its details already on the page', async () => {
        const page = await pia.get('/business');
        assert.equal(page.status, 200);
        assert.deepEqual(openIds(page.body), [], 'nothing open at first');
        assert.doesNotMatch(page.body, /href="\/business\?month=/, 'no month is a link any more');
        // Native <details>: the summary opens it with a tap, Enter or Space, with or without JavaScript.
        for (const id of [`money-${thisMonth}`, `money-${lastMonth}`, `ahead-${ahead}`]) {
            assert.match(
                page.body,
                new RegExp(`<details class="business__month" id="${id}">\\s*<summary class="business__month-summary">`),
                id
            );
        }
        const summary = page.body.slice(page.body.indexOf(`id="money-${lastMonth}"`));
        assert.match(
            textOf(summary.slice(0, summary.indexOf('</summary>'))),
            /, Invoiced: \$0\.00 , Collected: \$0\.00/,
            'each figure in the summary is named for screen readers'
        );
        assert.match(drillOf(page.body, `money-${thisMonth}`), /Planner usage in /);
        assert.match(drillOf(page.body, `ahead-${ahead}`), /Ada and Ben/);
        assert.doesNotMatch(page.body, /data-row-link/);
    });

    it('months with nothing in them share one line at the end of each list (REQ-110)', async () => {
        const { body } = await pia.get('/business');
        const start = (kind) => body.indexOf(`id="${kind}-quiet"`);
        assert.ok(start('money') > 0 && start('ahead') > start('money'));
        assert.doesNotMatch(body, /id="(money|ahead)-quiet" open/, 'folded at first');
        const isFolded = (kind, month) => body.indexOf(`id="${kind}-${month}"`) > start(kind);

        // Hours or a wedding keep a month in the list, and so does being the current month.
        for (const back of [0, -1, -2, -4])
            assert.equal(isFolded('money', shiftMonth(thisMonth, back)), false, `money ${back}`);
        for (const back of [-3, -5])
            assert.equal(isFolded('money', shiftMonth(thisMonth, back)), true, `money ${back}`);
        assert.equal(isFolded('ahead', thisMonth), false);
        assert.equal(isFolded('ahead', ahead), false);
        assert.equal(isFolded('ahead', shiftMonth(thisMonth, 1)), true);
        assert.match(
            textOf(body),
            new RegExp(`${BUSINESS_MONTHS - 4} months with nothing invoiced, collected or logged`)
        );
        assert.match(textOf(body), new RegExp(`${BUSINESS_MONTHS - 2} months without a wedding`));

        // A folded month that is asked for comes back into the list, open.
        const asked = shiftMonth(thisMonth, -3);
        const page = (await pia.get(`/business?month=${asked}`)).body;
        assert.deepEqual(openIds(page), [`money-${asked}`]);
        assert.ok(page.indexOf(`id="money-${asked}"`) < page.indexOf('id="money-quiet"'));
    });

    it('?month= opens that month on load, in the money list or the weddings-ahead list', async () => {
        assert.deepEqual(openIds((await pia.get(`/business?month=${thisMonth}`)).body), [`money-${thisMonth}`]);
        assert.deepEqual(openIds((await pia.get(`/business?month=${lastMonth}`)).body), [`money-${lastMonth}`]);
        assert.deepEqual(openIds((await pia.get(`/business?month=${ahead}`)).body), [`ahead-${ahead}`]);
    });

    it('this month: the planner’s usage, the hours by wedding, and room for more work', async () => {
        const drill = drillOf((await pia.get('/business')).body, `money-${thisMonth}`);
        assert.match(drill, /Planner usage in /);
        assert.match(
            drill,
            /By planner .* Pia \(you\) 1h 30m 120h 00m \(default\) 1% \$0\.00 \$0\.00 Room \(25% expected\)/
        );
        assert.match(drill, /1h 30m logged of 120h 00m available \(1%\)\. 118h 30m still available\./);
        assert.match(drill, /count as 120 hours a month/);
        assert.match(drill, /Hours by wedding .*Ada and Ben 1h 30m \$60\.00/, 'at the rate of 40 an hour');
        assert.doesNotMatch(drill, /5h 00m/, 'Quinn’s time on the shared wedding is not Pia’s');
        assert.match(drill, /Weddings in .* Cleo First/);
        assert.doesNotMatch(drill, /Archived Pair|Vendor Gig|Dee Last/);
        // Ada (ahead), the undated couple and Cleo (1st of the month) are still to come; Dee is over.
        assert.match(drill, /still to come in .*? 3, 1 of them without a date/);
        assert.match(drill, /30h 00m over 3 wedding-months .*: 10h 00m per wedding a month/);
        assert.match(drill, /3 × 10h 00m = 30h 00m, 25% of the hours available\./);
        assert.match(
            drill,
            /Can the business take on more work\? Yes\. There is room for about 9 more weddings before the planners reach their hours\./
        );
        assert.doesNotMatch(drill, /You see each planner’s totals only/, 'no team, no team note');
    });

    it('last month: only its own days, and no bandwidth answer for the past', async () => {
        const drill = drillOf((await pia.get('/business')).body, `money-${lastMonth}`);
        assert.match(drill, /10h 00m logged of 120h 00m available \(8%\)/, 'the last day counts, the 1st does not');
        assert.match(drill, /Dee Last/);
        assert.doesNotMatch(drill, /Cleo First/);
        assert.match(drill, /answered for this month and the months ahead/);
        assert.doesNotMatch(drill, /room for about|Room for more work/);
    });

    it('a month ahead opens under its row in the weddings-ahead list', async () => {
        const page = await pia.get('/business');
        const drill = drillOf(page.body, `ahead-${ahead}`);
        assert.match(drill, /No time logged in/);
        assert.match(drill, /Weddings in .* Ada and Ben/);
        assert.match(drill, /still to come in .*? 2, 1 of them without a date/);
        assert.match(drill, /2 × 10h 00m = 20h 00m, 17% of the hours available\./);
        assert.ok(page.body.indexOf(`id="ahead-${ahead}"`) > page.body.indexOf('business-capacity-heading'));
    });

    it('a month the page does not show, or not a month, opens nothing and has no dropdown', async () => {
        for (const month of [shiftMonth(thisMonth, -12), shiftMonth(thisMonth, 12), '2026-13', 'x', '../time']) {
            const page = await pia.get(`/business?month=${encodeURIComponent(month)}`);
            assert.equal(page.status, 200, month);
            assert.equal(drillOf(page.body, `money-${month}`), '', month);
            assert.deepEqual(openIds(page.body), [], month);
        }
    });

    it('the planner’s own hours a month from Settings change the answer, and are checked', async () => {
        const saved = await pia.post('/settings/business', { business_name: 'Pia Plans', monthly_hours: '40' });
        assert.equal(saved.status, 302);
        let drill = drillOf((await pia.get('/business')).body, `money-${thisMonth}`);
        assert.match(drill, /40 \(from your Settings\)/);
        assert.match(drill, /Pia \(you\) 1h 30m 40h 00m 4%/);
        assert.match(drill, /Only just\. The planners are expected to use 75% of their hours\./);
        assert.doesNotMatch(drill, /\(default\)|count as 120 hours/);

        await pia.post('/settings/business', { business_name: 'Pia Plans', monthly_hours: '20' });
        drill = drillOf((await pia.get('/business')).body, `money-${thisMonth}`);
        assert.match(
            drill,
            /No\. The planners are expected to need 10h 00m more than they have, the work of about 1 more planner\./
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
        const drill = drillOf((await quinn.get('/business')).body, `money-${thisMonth}`);
        assert.match(drill, /Quinn \(you\) 5h 00m/);
        assert.match(drill, /5h 00m logged of/);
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
        const drill = drillOf((await quinn.get('/business')).body, `money-${thisMonth}`);
        assert.match(drill, /6h 00m logged of/);
        assert.match(drill, /Hours logged, at the planners’ rates \$50\.00/);
        assert.match(drill, /5h 00m of the time logged has no hourly rate/);
    });

    it('an agency administrator sees each planner’s totals, never their detail (decision D2)', async () => {
        ann = await registerPlanner(app.baseUrl, 'Ann', 'ann@example.com');
        const annId = await idOf('ann@example.com');
        const agency = await one(`INSERT INTO agencies (name, created_by) VALUES ('Ann Co', $1) RETURNING id;`, [
            annId
        ]);
        await q(
            `INSERT INTO agency_members (agency_id, user_id, role) VALUES ($1, $2, 'admin'), ($1, $3, 'planner');`,
            [agency.id, annId, piaId]
        );
        // Pia invoices 500 this month; Ann logs 2h on a wedding of her own.
        const ada = (await one(`SELECT id FROM weddings WHERE name = 'Ada and Ben';`)).id;
        const invoice = await one(
            `INSERT INTO invoices (wedding_id, issuer_id, number, title, issued_on, due_on) VALUES ($1, $2, 1, 'Planning', $3, $3::date + 30) RETURNING id;`,
            [ada, piaId, today]
        );
        await q(
            `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price) VALUES ($1, 'Fee', 1, 500);`,
            [invoice.id]
        );
        const annWedding = await wedding(annId, 'Ann Own Couple', `${ahead}-20`);
        await logTime(annWedding, annId, `${thisMonth}-01`, 120);

        const page = await ann.get('/business');
        assert.equal(page.status, 200);
        const body = textOf(page.body);
        assert.match(body, /across your company’s planners/);
        assert.match(body, /Your planners logged 3h 30m in/, 'Ann’s 2h and Pia’s 1h 30m');
        const drill = drillOf(page.body, `money-${thisMonth}`);
        assert.match(drill, /Ann \(you\) 2h 00m 120h 00m \(default\) 2% \$0\.00 \$0\.00 Not enough time logged yet/);
        assert.match(drill, /Pia 1h 30m 120h 00m \(default\) 1% \$500\.00 \$0\.00 Room \(25% expected\)/);
        assert.match(drill, /You see each planner’s totals only/);
        assert.match(drill, /3h 30m logged of 240h 00m available \(1%\)/, 'the business’s totals');
        assert.match(drill, /Invoiced \$500\.00/, 'the company’s invoices');
        assert.match(drill, /1 planner logged no time from .* so they are left out/);
        assert.match(drill, /Hours available a month 120h 00m, from 1 planner /);
        assert.match(drill, /Your own hours by wedding .*Ann Own Couple 2h 00m/);
        // None of Pia's weddings, entries or the inputs behind her answer, in any month.
        for (const month of [`money-${thisMonth}`, `money-${lastMonth}`, `ahead-${ahead}`]) {
            const text = drillOf(page.body, month);
            assert.doesNotMatch(text, /Ada and Ben|Undated Couple|Cleo First|Dee Last/, month);
            assert.doesNotMatch(text, /wedding-months|per wedding a month|still to come/, month);
        }
        assert.doesNotMatch(body, /Ada and Ben|Undated Couple|Cleo First|Dee Last/);
        assert.match(drillOf(page.body, `money-${lastMonth}`), /Pia 10h 00m/, 'a month’s total is a total');

        // Pia, a member, still sees only herself: no Ann, no company totals.
        const pias = await pia.get('/business');
        const own = drillOf(pias.body, `money-${thisMonth}`);
        assert.match(own, /Pia \(you\) 1h 30m/);
        assert.doesNotMatch(textOf(pias.body), /Ann|2h 00m|3h 30m/);
        assert.doesNotMatch(textOf(pias.body), /across your company’s planners/);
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
            await ann.post('/language', { language: lang, return_to: '/business' });
            const page = await pia.get('/business');
            for (const id of [`money-${thisMonth}`, `money-${lastMonth}`, `ahead-${ahead}`])
                assert.notEqual(drillOf(page.body, id), '', `${lang} ${id}`);
            assert.doesNotMatch(textOf(page.body), /business\.[a-zA-Z.]+|settings\.[a-zA-Z]+/, lang);
            // An agency administrator's page uses the team wording.
            const team = await ann.get('/business');
            assert.doesNotMatch(textOf(team.body), /business\.[a-zA-Z.]+/, `${lang} team`);
            const settings = textOf((await pia.get('/settings')).body);
            assert.doesNotMatch(settings, /field\.monthly_hours|settings\.monthlyHours/, lang);
        }
    });
});
