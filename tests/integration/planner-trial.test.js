import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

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
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe("playground: a planner's trial (REQ-114)", { skip: skipWithoutDb }, () => {
    let app;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    /** Starts a planner's trial (at most 10 per run, trialLimiter); returns the visitor and the account's id. */
    const startTrial = async (language) => {
        const visitor = new TestClient(app.baseUrl);
        await visitor.get('/try');
        if (language) {
            await visitor.post('/language', { language });
            await visitor.get('/try');
        }
        const started = await visitor.post('/try', { as: 'planner' });
        const { id } = await one(`SELECT id FROM users WHERE is_trial ORDER BY created_at DESC, id LIMIT 1;`);
        return { visitor, started, id };
    };
    const signUp = async (visitor, as, email, name = 'Rae') => {
        await visitor.get('/register');
        return visitor.post('/register', {
            as,
            name,
            business_name: as === 'planner' ? 'Rae Weddings' : '',
            email,
            password: PASSWORD,
            confirm_password: PASSWORD
        });
    };
    const openWedding = async (visitor, userId, name) => {
        const { id } = await one(
            `SELECT w.id FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id WHERE wm.user_id = $1 AND w.name = $2;`,
            [userId, name]
        );
        await visitor.get('/planner');
        await visitor.post(`/planner/weddings/${id}/open`, {});
        return id;
    };

    before(async () => {
        app = await startTestApp();
        Object.assign(process.env, STRIPE_ENV); // plan limits only apply with billing on
    });
    after(async () => {
        for (const key of Object.keys(STRIPE_ENV)) delete process.env[key];
        await app?.close();
    });

    it('/try offers a trial for planners and one for couples', async () => {
        const { body } = await new TestClient(app.baseUrl).get('/try');
        assert.match(body, /name="as" value="planner"/);
        assert.match(body, /name="as" value="couple"/);
    });

    it('opens on the planner dashboard with two weddings, and every Professional page works', async () => {
        const { visitor, started, id } = await startTrial();
        assert.equal(started.location, '/planner');
        const home = await visitor.get('/planner');
        assert.equal(home.status, 200);
        assert.match(home.body, /class="trial-banner"[^]*href="\/register"/);
        assert.match(textOf(home.body), /Maya &amp; Jordan/);
        assert.match(textOf(home.body), /Elena &amp; Marc/);
        assert.doesNotMatch(home.body, /action="\/planner\/setup\/hide"/, 'the setup list waits for a real account');

        assert.match(
            textOf((await visitor.get('/leads')).body),
            /Nora &amp; Felix[^]*Isabel &amp; Theo|Isabel &amp; Theo/
        );
        assert.match(textOf((await visitor.get('/automations')).body), /Photographer booked/);
        assert.equal((await visitor.get('/business')).status, 200);

        await openWedding(visitor, id, 'Maya & Jordan');
        const invoices = await visitor.get('/invoices');
        assert.equal(invoices.status, 200);
        assert.match(textOf(invoices.body), /Full planning/);
        assert.match(textOf(invoices.body), /3,200/);

        const account = await one(
            `SELECT u.account_type, u.is_trial, u.email, u.founding_number,
                    (SELECT COUNT(*)::int FROM leads WHERE user_id = u.id) AS leads,
                    (SELECT COUNT(*)::int FROM automations WHERE user_id = u.id AND enabled) AS automations,
                    (SELECT COUNT(*)::int FROM checklist_tasks t JOIN wedding_members wm ON wm.wedding_id = t.wedding_id
                      WHERE wm.user_id = u.id AND t.due_date < CURRENT_DATE - 1) AS overdue
             FROM users u WHERE u.id = $1;`,
            [id]
        );
        assert.equal(account.account_type, 'planner');
        assert.equal(account.is_trial, true);
        assert.match(account.email, /\.invalid$/);
        assert.deepEqual([account.leads, account.automations, account.overdue], [2, 1, 0]);
    });

    it('the examples are in the visitor’s language, and the instalments add up to the invoice', async () => {
        const { id } = await startTrial('fr');
        assert.equal((await one('SELECT name FROM automations WHERE user_id = $1;', [id])).name, 'Photographe réservé');
        const sums = await one(
            `SELECT i.title, (SELECT SUM(quantity * unit_price) FROM invoice_lines l WHERE l.invoice_id = i.id) AS lines,
                    (SELECT SUM(amount) FROM invoice_installments s WHERE s.invoice_id = i.id) AS installments,
                    (SELECT COUNT(*)::int FROM invoice_payments p WHERE p.invoice_id = i.id) AS payments
             FROM invoices i WHERE i.issuer_id = $1;`,
            [id]
        );
        assert.equal(sums.title, 'Organisation complète');
        assert.equal(Number(sums.lines), Number(sums.installments));
        assert.equal(sums.payments, 0, 'no payments, so the invoice and its wedding can be deleted after signing up');
    });

    it('marking the photographer as booked runs the example automation', async () => {
        const { visitor, id } = await startTrial();
        const wedding = await openWedding(visitor, id, 'Maya & Jordan');
        const vendor = await one(`SELECT id FROM vendors WHERE wedding_id = $1 AND category = 'Photographer';`, [
            wedding
        ]);
        await visitor.get('/vendors');
        await visitor.post(`/vendors/${vendor.id}/status`, { status: 'Booked' });
        const run = await one(
            `SELECT r.status, r.tasks_added FROM automation_runs r JOIN automations a ON a.id = r.automation_id
             WHERE a.user_id = $1;`,
            [id]
        );
        assert.deepEqual({ ...run }, { status: 'done', tasks_added: 4 });
    });

    it('takes no founding number, and what reaches other people needs a real account', async () => {
        const next = async () => (await one('SELECT next_number FROM founding_counter;')).next_number;
        const founding = await next();
        const { visitor, id } = await startTrial();
        const wedding = await openWedding(visitor, id, 'Maya & Jordan');
        const invoice = await one('SELECT id FROM invoices WHERE wedding_id = $1;', [wedding]);
        const lead = await one('SELECT id FROM leads WHERE user_id = $1 LIMIT 1;', [id]);
        const refused = [
            ['/planner/weddings', { name: 'Another' }],
            [`/leads/${lead.id}/book`, {}],
            ['/leads/form', { action: 'on' }],
            [`/invoices/${invoice.id}/send`, {}],
            ['/settings/payments/connect', {}],
            ['/billing/checkout', { plan: 'solo', interval: 'month' }],
            ['/settings/invites', { email: 'friend@example.com', role: 'client' }]
        ];
        for (const [path, body] of refused) {
            await visitor.get('/planner');
            assert.equal((await visitor.post(path, body)).location, '/register', path);
        }
        assert.equal(await next(), founding);
        const account = await one('SELECT founding_number, inquiry_on FROM users WHERE id = $1;', [id]);
        assert.equal(account.founding_number, null);
        assert.notEqual(account.inquiry_on, true);
    });

    it('signing up as a planner keeps everything and starts a fresh trial period', async () => {
        const { visitor, id } = await startTrial();
        await q(`UPDATE users SET trial_ends_at = NOW() + INTERVAL '2 days' WHERE id = $1;`, [id]);
        const form = await visitor.get('/register');
        assert.match(form.body, /name="as" value="planner"/, 'the planner form opens by itself');
        const signed = await signUp(visitor, 'planner', 'rae@example.com');
        assert.equal(signed.location, '/planner');
        assert.match(textOf((await visitor.get('/planner')).body), /everything in your trial is saved/);
        const account = await one(
            `SELECT id, account_type, is_trial, founding_number,
                    ROUND(EXTRACT(EPOCH FROM trial_ends_at - NOW()) / 86400)::int AS days,
                    (SELECT COUNT(*)::int FROM leads WHERE user_id = users.id) AS leads,
                    (SELECT COUNT(*)::int FROM wedding_members wm JOIN weddings w ON w.id = wm.wedding_id
                      WHERE wm.user_id = users.id AND w.planner_managed) AS weddings
             FROM users WHERE email = 'rae@example.com';`
        );
        assert.deepEqual(
            { ...account },
            { id, account_type: 'planner', is_trial: false, founding_number: null, days: 14, leads: 2, weddings: 2 }
        );
        const invoice = await one('SELECT issuer_name, issuer_email FROM invoices WHERE issuer_id = $1;', [id]);
        assert.deepEqual({ ...invoice }, { issuer_name: 'Rae Weddings', issuer_email: 'rae@example.com' });

        await visitor.post('/planner/weddings', { name: 'First real client' });
        const claimed = await one('SELECT founding_number FROM users WHERE id = $1;', [id]);
        assert.ok(claimed.founding_number > 0, 'the first real client wedding claims the founding number');
    });

    it("signing up as a couple keeps the weddings, without the planner's own records", async () => {
        const { visitor, id } = await startTrial();
        const signed = await signUp(visitor, 'couple', 'pair@example.com', 'Pair');
        assert.equal(signed.location, '/');
        assert.equal((await visitor.get('/')).status, 200);
        const account = await one(
            `SELECT account_type, trial_ends_at,
                    (SELECT COUNT(*)::int FROM leads WHERE user_id = users.id) AS leads,
                    (SELECT COUNT(*)::int FROM automations WHERE user_id = users.id) AS automations,
                    (SELECT COUNT(*)::int FROM invoices WHERE issuer_id = users.id) AS invoices,
                    (SELECT COUNT(*)::int FROM wedding_members wm JOIN weddings w ON w.id = wm.wedding_id
                      WHERE wm.user_id = users.id AND NOT w.planner_managed) AS weddings
             FROM users WHERE id = $1;`,
            [id]
        );
        assert.deepEqual(
            { ...account },
            { account_type: 'couple', trial_ends_at: null, leads: 0, automations: 0, invoices: 0, weddings: 2 }
        );
    });

    it('is deleted with everything in it after a day, and another trial is untouched', async () => {
        const old = await startTrial();
        const kept = await startTrial();
        const weddings = (await q('SELECT wedding_id FROM wedding_members WHERE user_id = $1;', [old.id])).rows.map(
            (row) => row.wedding_id
        );
        await q(`UPDATE users SET last_seen_at = NOW() - INTERVAL '25 hours' WHERE id = $1;`, [old.id]);
        await startTrial(); // starting a trial clears expired ones
        const left = await one(
            `SELECT (SELECT COUNT(*)::int FROM users WHERE id = $1) AS users,
                    (SELECT COUNT(*)::int FROM weddings WHERE id = ANY($2)) AS weddings,
                    (SELECT COUNT(*)::int FROM invoices WHERE wedding_id = ANY($2)) AS invoices,
                    (SELECT COUNT(*)::int FROM leads WHERE user_id = $1) AS leads,
                    (SELECT COUNT(*)::int FROM templates WHERE user_id = $1) AS templates;`,
            [old.id, weddings]
        );
        assert.deepEqual({ ...left }, { users: 0, weddings: 0, invoices: 0, leads: 0, templates: 0 });
        assert.equal((await q('SELECT 1 FROM leads WHERE user_id = $1;', [kept.id])).rowCount, 2);
        const other = (await one('SELECT id FROM leads WHERE user_id = $1 LIMIT 1;', [kept.id])).id;
        const { visitor } = await startTrial();
        assert.equal((await visitor.get(`/leads/${other}`)).status, 404, "one trial cannot open another's lead");
    });
});
