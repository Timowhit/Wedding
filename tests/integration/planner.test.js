import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';

/** Registers a planner through the real form. */
const registerPlanner = async (baseUrl, name, email, businessName = '') => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    const response = await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: businessName,
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return { client, response };
};

describe('planner accounts and founding spots', { skip: skipWithoutDb }, () => {
    let app;
    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('start page and planner sign-up say "Start now", never "Sign up"', async () => {
        const visitor = new TestClient(app.baseUrl);
        const start = await visitor.get('/start');
        assert.equal(start.status, 200);
        assert.match(start.body, /href="\/register\?as=planner"/);
        assert.match(start.body, /href="\/register\?as=couple"/);
        const form = await visitor.get('/register?as=planner');
        for (const page of [start.body, form.body]) {
            assert.match(page, /Start now/);
            assert.doesNotMatch(page, /Sign up/i);
        }
        assert.match(form.body, /name="business_name"/);
        assert.match(form.body, /<input type="hidden" name="as" value="planner">/);
    });

    it('the Google button on the sign-up form says "Start now" too', async () => {
        const saved = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
        process.env.GOOGLE_CLIENT_ID = 'test-client-id';
        process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
        try {
            const form = await new TestClient(app.baseUrl).get('/register?as=planner');
            assert.match(form.body, /href="\/auth\/google/);
            assert.doesNotMatch(form.body, /Sign up/i);
        } finally {
            if (saved.id === undefined) delete process.env.GOOGLE_CLIENT_ID;
            else process.env.GOOGLE_CLIENT_ID = saved.id;
            if (saved.secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
            else process.env.GOOGLE_CLIENT_SECRET = saved.secret;
        }
    });

    it('planner sign-up has no wedding and no founding number yet', async () => {
        const { response } = await registerPlanner(app.baseUrl, 'Paula', 'paula@example.com', 'Paula Events');
        assert.equal(response.status, 302);
        assert.equal(response.location, '/planner');
        const { rows } = await app.pool.query(
            `SELECT u.account_type, u.founding_number, u.business_name,
                    (SELECT COUNT(*)::int FROM wedding_members wm WHERE wm.user_id = u.id) AS memberships
             FROM users u WHERE email = 'paula@example.com';`
        );
        assert.deepEqual(rows[0], {
            account_type: 'planner',
            founding_number: null,
            business_name: 'Paula Events',
            memberships: 0
        });
    });

    it('planners land on /planner after signing in', async () => {
        const client = new TestClient(app.baseUrl);
        await client.get('/login');
        const login = await client.post('/login', { email: 'paula@example.com', password: PASSWORD });
        assert.equal(login.location, '/planner');
    });

    it('a couple can become a planner and keeps their wedding unchanged', async () => {
        const couple = await registeredClient(app.baseUrl, 'Rene', 'rene@example.com');
        assert.match((await couple.get('/settings')).body, /action="\/settings\/become-planner"/);
        const upgraded = await couple.post('/settings/become-planner');
        assert.equal(upgraded.location, '/planner');
        const { rows } = await app.pool.query(
            `SELECT u.account_type, u.founding_number, w.planner_managed
             FROM users u JOIN wedding_members wm ON wm.user_id = u.id JOIN weddings w ON w.id = wm.wedding_id
             WHERE u.email = 'rene@example.com';`
        );
        assert.deepEqual(rows, [{ account_type: 'planner', founding_number: null, planner_managed: false }]);
        assert.doesNotMatch((await couple.get('/settings')).body, /action="\/settings\/become-planner"/);
    });

    it('non-planners get a 404 on the planner dashboard', async () => {
        const couple = await registeredClient(app.baseUrl, 'Ola', 'ola@example.com');
        assert.equal((await couple.get('/planner')).status, 404);
        await couple.get('/');
        assert.equal((await couple.post('/planner/weddings', { name: 'Sneaky' })).status, 404);
    });

    it('a planner with no weddings sees how to claim a founding spot and can open Settings', async () => {
        const planner = new TestClient(app.baseUrl);
        await planner.get('/login');
        await planner.post('/login', { email: 'paula@example.com', password: PASSWORD });
        const dashboard = await planner.get('/planner');
        assert.equal(dashboard.status, 200);
        assert.match(dashboard.body, /Add your first client wedding to claim your founding spot/);
        assert.equal((await planner.get('/')).location, '/planner', 'no wedding yet: back to the planner dashboard');

        const settings = await planner.get('/settings');
        assert.equal(settings.status, 200);
        assert.match(settings.body, /action="\/settings\/business"/);
        assert.doesNotMatch(settings.body, /action="\/settings\/invites"/);
        assert.equal(
            (await planner.post('/settings/appearance', { palette: 'navy', mode: 'light' })).location,
            '/settings#card-appearance'
        );
    });

    it('the first client wedding claims founding #1; later ones do not', async () => {
        const planner = new TestClient(app.baseUrl);
        await planner.get('/login');
        await planner.post('/login', { email: 'paula@example.com', password: PASSWORD });
        await planner.get('/planner');
        const trialEnd = async () =>
            (await app.pool.query(`SELECT trial_ends_at FROM users WHERE email = 'paula@example.com';`)).rows[0]
                .trial_ends_at;
        const before = await trialEnd();
        const nextYear = new Date().getFullYear() + 1;
        const created = await planner.post('/planner/weddings', {
            name: 'Ana & Luis',
            wedding_date: `${nextYear}-05-02`
        });
        assert.equal(created.location, '/planner');
        const page = await planner.get('/planner');
        assert.match(page.body, /You’re founding planner #1/);
        assert.match(page.body, /Your free Professional trial now runs 30 days\./);
        assert.match(page.body, /Ana &amp; Luis/);
        // Founding Planner Program (CLD-105): the 14-day trial grows to 30 days from its start.
        const DAY_MS = 24 * 60 * 60 * 1000;
        assert.equal((await trialEnd()) - before, 16 * DAY_MS);

        await planner.post('/planner/weddings', { name: 'Mia & Theo', wedding_date: '' });
        const { rows } = await app.pool.query(
            `SELECT u.founding_number, w.name, w.planner_managed, wm.role
             FROM users u JOIN wedding_members wm ON wm.user_id = u.id JOIN weddings w ON w.id = wm.wedding_id
             WHERE u.email = 'paula@example.com' ORDER BY w.name;`
        );
        assert.deepEqual(rows, [
            { founding_number: 1, name: 'Ana & Luis', planner_managed: true, role: 'owner' },
            { founding_number: 1, name: 'Mia & Theo', planner_managed: true, role: 'owner' }
        ]);
        assert.equal((await planner.post('/planner/weddings', { name: '' })).status, 400);
        assert.equal((await trialEnd()) - before, 16 * DAY_MS, 'later weddings add nothing');
    });

    let ended;
    it('a trial that already ended is not reopened by a founding spot (CLD-105)', async () => {
        const { claimFoundingNumber } = await import('../../src/models/founding.js');
        ({ client: ended } = await registerPlanner(app.baseUrl, 'Ended', 'ended@example.com'));
        await app.pool.query(
            `UPDATE users SET trial_ends_at = now() - interval '1 day' WHERE email = 'ended@example.com';`
        );
        const client = await app.pool.connect();
        try {
            await client.query('BEGIN');
            const id = (await client.query(`SELECT id FROM users WHERE email = 'ended@example.com';`)).rows[0].id;
            assert.ok(await claimFoundingNumber(client, id));
            const row = (await client.query(`SELECT trial_ends_at < now() AS ended FROM users WHERE id = $1;`, [id]))
                .rows[0];
            assert.equal(row.ended, true);
        } finally {
            await client.query('ROLLBACK');
            client.release();
        }
    });

    describe('the founding planners’ feedback channel (CLD-105)', () => {
        let email;
        let outbox;
        let paula;
        before(async () => {
            email = await import('../../src/services/email.js');
            paula = new TestClient(app.baseUrl);
            await paula.get('/login');
            await paula.post('/login', { email: 'paula@example.com', password: PASSWORD });
        });
        after(() => {
            email.setEmailTransport(null);
            delete process.env.FEEDBACK_EMAIL;
        });

        it('only founding planners have it, and it says when it is not open yet', async () => {
            // The planner above, whose founding spot was rolled back, has none.
            const other = ended;
            assert.equal((await other.get('/feedback')).status, 404);
            assert.equal((await other.post('/feedback', { message: 'Hi' })).status, 404);
            const page = await paula.get('/feedback');
            assert.equal(page.status, 200);
            assert.match(page.body, /The feedback channel is not open yet/);
            assert.match((await paula.get('/planner')).body, /href="\/feedback"/);
        });

        it('sends the message to the owner with replies going to the planner', async () => {
            process.env.FEEDBACK_EMAIL = 'owner@example.com';
            outbox = [];
            email.setEmailTransport(async (message) => {
                outbox.push(message);
            });
            await paula.get('/feedback');
            const empty = await paula.post('/feedback', { message: '   ' });
            assert.equal(empty.status, 400);
            const sent = await paula.post('/feedback', { message: 'The seating chart <b>is</b> great.' });
            assert.equal(sent.location, '/feedback');
            await email.settleEmails();
            assert.equal(outbox.length, 1);
            assert.equal(outbox[0].to, 'owner@example.com');
            assert.equal(outbox[0].headers['Reply-To'], 'paula@example.com');
            assert.match(outbox[0].subject, /Feedback from founding planner #1/);
            assert.match(outbox[0].text, /The seating chart <b>is<\/b> great\./);
            assert.doesNotMatch(outbox[0].html, /<b>is<\/b>/, 'escaped in the HTML part');
            assert.match((await paula.get('/feedback')).body, /Thank you\. Your feedback was sent\./);
        });

        it('a failed send keeps the message on the page', async () => {
            email.setEmailTransport(async () => {
                throw new Error('timeout');
            });
            await paula.get('/feedback');
            const failed = await paula.post('/feedback', { message: 'Keep me' });
            assert.equal(failed.status, 502);
            assert.match(failed.body, />Keep me<\/textarea>/);
        });
    });

    it('the overview shows deadlines, decisions and budget per wedding, with filters', async () => {
        const planner = new TestClient(app.baseUrl);
        await planner.get('/login');
        await planner.post('/login', { email: 'paula@example.com', password: PASSWORD });
        const ana = (await app.pool.query(`SELECT id FROM weddings WHERE name = 'Ana & Luis';`)).rows[0].id;
        await app.pool.query(
            `INSERT INTO checklist_tasks (wedding_id, text, category, due_date) VALUES ($1, 'Send invitations', 'Invitations', '2020-01-15');
             INSERT INTO decisions (wedding_id, title, due_date) VALUES ($1, 'Choose the menu', CURRENT_DATE + 10);
             INSERT INTO decisions (wedding_id, title, status, comment) VALUES ($1, 'Pick the band', 'changes_requested', 'Louder');
             INSERT INTO budget_limits (wedding_id, total) VALUES ($1, 1000);
             INSERT INTO budget_items (wedding_id, name, category, amount) VALUES ($1, 'Venue', 'Venue', 1200);
             INSERT INTO guests (wedding_id, name, rsvp) VALUES ($1, 'Grandma', 'Confirmed'), ($1, 'Uncle', 'Pending');`.replaceAll(
                '$1',
                `'${ana}'`
            )
        );
        await app.pool
            .query(
                `INSERT INTO weddings (name, wedding_date, planner_managed) VALUES ('Past Couple', '2020-06-01', true) RETURNING id;`
            )
            .then(({ rows }) =>
                app.pool.query(
                    `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'owner' FROM users WHERE email = 'paula@example.com';`,
                    [rows[0].id]
                )
            );

        const page = await planner.get('/planner');
        assert.match(page.body, /Send invitations/);
        assert.match(page.body, /Choose the menu/);
        assert.match(page.body, /1 open decision/);
        // The total at the top counts the same thing as the cards: decisions waiting on couples.
        assert.match(
            page.body,
            /<span class="stat-value">1<\/span><span class="stat-label">decisions waiting on couples/
        );
        assert.match(page.body, /\$1,200\.00 of \$1,000\.00/);
        assert.match(page.body, /over budget/i);
        assert.match(page.body, /1 of 2 guests confirmed/);
        assert.match(page.body, /1 overdue task/);
        assert.doesNotMatch(page.body, /<h3 class="card-title">Past Couple<\/h3>/, 'upcoming weddings by default');

        assert.match((await planner.get('/planner?when=past')).body, /Past Couple/);
        const search = await planner.get('/planner?when=all&q=mia');
        // Checked on the cards: the header's wedding switcher always lists every wedding.
        assert.match(search.body, /<h3 class="card-title">Mia &amp; Theo<\/h3>/);
        assert.doesNotMatch(search.body, /<h3 class="card-title">Ana &amp; Luis<\/h3>/);

        const opened = await planner.post(`/planner/weddings/${ana}/open`);
        assert.equal(opened.location, '/');
        assert.match(
            (await planner.get('/')).body,
            /aria-current="true">\s*<span class="wedding-menu__name">Ana &amp; Luis/
        );
    });

    it("each wedding card shows that wedding's next appointment (CLD-001)", async () => {
        const planner = new TestClient(app.baseUrl);
        await planner.get('/login');
        await planner.post('/login', { email: 'paula@example.com', password: PASSWORD });
        const ana = (await app.pool.query(`SELECT id FROM weddings WHERE name = 'Ana & Luis';`)).rows[0].id;
        const stranger = (
            await app.pool.query(
                `INSERT INTO weddings (name, wedding_date) VALUES ('Not Paula', '2099-12-01') RETURNING id;`
            )
        ).rows[0].id;
        await app.pool.query(
            `INSERT INTO appointments (wedding_id, title, starts_on, starts_at) VALUES
                ($1, 'Old fitting', '2020-03-01', '09:00'),
                ($1, 'Untimed call', '2099-01-05', NULL),
                ($1, 'Venue walkthrough', '2099-01-05', '10:00'),
                ($1, 'Cake tasting', '2099-02-01', '15:00'),
                ($2, 'Not yours', '2099-01-01', '08:00');`,
            [ana, stranger]
        );

        const body = (await planner.get('/planner?when=all')).body;
        const card = (name) =>
            body
                .split('<li class="card wedding-card">')
                .slice(1)
                .find((part) => part.includes(`<h3 class="card-title">${name}</h3>`)) ?? '';
        assert.match(
            card('Ana &amp; Luis'),
            /<dt>Next appointment<\/dt><dd>Venue walkthrough · [^<]*2099[^<]*, 10:00 AM<span class="zone-note" data-zone-note data-zone="[^"]+" data-day="2099-[^"]+" hidden> \([^<]+ time\)<\/span><\/dd>/,
            'the soonest from today, timed before untimed on the same day'
        );
        assert.doesNotMatch(body, /Old fitting|Untimed call|Cake tasting/, 'only the next one, never a past one');
        assert.ok(card('Mia &amp; Theo'), 'Mia & Theo has a card');
        assert.doesNotMatch(card('Mia &amp; Theo'), /Next appointment/, 'a wedding without one shows nothing');
        assert.doesNotMatch(body, /Not yours/, "another wedding's appointment never shows");

        await app.pool.query(`DELETE FROM appointments WHERE wedding_id = ANY($1);`, [[ana, stranger]]);
        await app.pool.query(`DELETE FROM weddings WHERE id = $1;`, [stranger]);
    });

    describe('handover', () => {
        const tokenIn = (body) => body.match(/\/invite\/([0-9a-f-]{36})/)?.[1];
        const idOf = async (email) =>
            (await app.pool.query('SELECT id FROM users WHERE email = $1;', [email])).rows[0].id;
        const rolesIn = async (weddingId) =>
            Object.fromEntries(
                (
                    await app.pool.query(
                        `SELECT u.email, wm.role FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE wm.wedding_id = $1;`,
                        [weddingId]
                    )
                ).rows.map((row) => [row.email, row.role])
            );
        let celia;
        let weddingId;
        let token;

        it('a couple hands their wedding to a planner', async () => {
            celia = await registeredClient(app.baseUrl, 'Celia', 'celia@example.com');
            weddingId = (
                await app.pool.query(`SELECT wedding_id FROM wedding_members WHERE user_id = $1;`, [
                    await idOf('celia@example.com')
                ])
            ).rows[0].wedding_id;
            await registeredClient(app.baseUrl, 'Dan', 'dan@example.com');
            await registeredClient(app.baseUrl, 'Vee', 'vee@example.com');
            await app.pool.query(
                `INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'editor'), ($1, $3, 'viewer');`,
                [weddingId, await idOf('dan@example.com'), await idOf('vee@example.com')]
            );

            const settings = await celia.get('/settings');
            assert.match(settings.body, /action="\/settings\/handover"/);
            const unconfirmed = await celia.post('/settings/handover', { email: '' });
            assert.equal(unconfirmed.status, 400);
            assert.equal(
                await app.pool.query(`SELECT 1 FROM wedding_invites WHERE role = 'planner';`).then((r) => r.rowCount),
                0
            );

            assert.equal((await celia.post('/settings/handover', { email: '', confirm: 'yes' })).location, '/settings');
            token = tokenIn((await celia.get('/settings')).body);
            assert.ok(token);

            const { client: hugo } = await registerPlanner(app.baseUrl, 'Hugo', 'hugo@example.com');
            const invitePage = await hugo.get(`/invite/${token}`);
            assert.match(invitePage.body, /As the planner you become the owner/);
            const accepted = await hugo.post(`/invite/${token}/accept`);
            assert.equal(accepted.location, '/');
            assert.match((await hugo.get('/')).body, /You’re founding planner #2/);

            assert.deepEqual(await rolesIn(weddingId), {
                'hugo@example.com': 'owner',
                'celia@example.com': 'client',
                'dan@example.com': 'client',
                'vee@example.com': 'viewer'
            });
            const wedding = await app.pool.query('SELECT planner_managed FROM weddings WHERE id = $1;', [weddingId]);
            assert.equal(wedding.rows[0].planner_managed, true);
            const used = await hugo.post(`/invite/${token}/accept`);
            assert.equal(used.location, `/invite/${token}`, 'a handover invite is single use');
        });

        it('couple accounts and visitors are offered the planner path', async () => {
            const gia = await registeredClient(app.baseUrl, 'Gia', 'gia@example.com');
            await gia.get('/settings');
            await gia.post('/settings/handover', { email: '', confirm: 'yes' });
            const giaToken = tokenIn((await gia.get('/settings')).body);

            const visitor = await new TestClient(app.baseUrl).get(`/invite/${giaToken}`);
            assert.match(visitor.body, /href="\/register\?as=planner"/);

            const kim = await registeredClient(app.baseUrl, 'Kim', 'kim@example.com');
            const kimView = await kim.get(`/invite/${giaToken}`);
            assert.match(kimView.body, /action="\/settings\/become-planner"/);
            assert.equal((await kim.post(`/invite/${giaToken}/accept`)).location, `/invite/${giaToken}`);
            const giaWedding = await app.pool.query(
                `SELECT w.planner_managed, wm.role FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
                 WHERE wm.user_id = $1;`,
                [await idOf('gia@example.com')]
            );
            assert.deepEqual(giaWedding.rows, [{ planner_managed: false, role: 'owner' }]);
        });

        it('planner weddings cannot be handed over, and only owners can start a handover', async () => {
            const hugo = new TestClient(app.baseUrl);
            await hugo.get('/login');
            await hugo.post('/login', { email: 'hugo@example.com', password: PASSWORD });
            await hugo.post(`/planner/weddings/${weddingId}/open`);
            assert.doesNotMatch((await hugo.get('/settings')).body, /action="\/settings\/handover"/);
            assert.equal(
                (await hugo.post('/settings/handover', { email: '', confirm: 'yes' })).location,
                '/settings#card-invite'
            );

            await celia.get('/');
            assert.equal((await celia.post('/settings/handover', { email: '', confirm: 'yes' })).location, '/settings');
            const pending = await app.pool.query(
                `SELECT COUNT(*)::int AS n FROM wedding_invites WHERE wedding_id = $1 AND accepted_at IS NULL AND role = 'planner';`,
                [weddingId]
            );
            assert.equal(pending.rows[0].n, 0);
        });

        it('clients cannot use owner routes', async () => {
            await celia.get('/settings');
            assert.equal((await celia.post('/settings/invites', { email: '', role: 'client' })).location, '/settings');
            const dan = await idOf('dan@example.com');
            assert.equal((await celia.post(`/settings/members/${dan}/delete`)).location, '/settings');
            assert.equal((await celia.post(`/settings/members/${dan}/role`, { role: 'viewer' })).location, '/settings');
            assert.equal((await rolesIn(weddingId))['dan@example.com'], 'client');
            const invites = await app.pool.query(
                `SELECT COUNT(*)::int AS n FROM wedding_invites WHERE wedding_id = $1 AND accepted_at IS NULL;`,
                [weddingId]
            );
            assert.equal(invites.rows[0].n, 0);
        });
    });

    it('claimFoundingNumber never exceeds 100 under concurrency', async () => {
        const { claimFoundingNumber, countFoundingSpotsLeft } = await import('../../src/models/founding.js');
        const { withTransaction } = await import('../../src/models/db.js');
        const users = await app.pool.query(
            `INSERT INTO users (email, account_type)
             SELECT 'racer' || n || '@example.com', 'planner' FROM generate_series(1, 5) AS n
             RETURNING id;`
        );
        await app.pool.query('UPDATE founding_counter SET next_number = 100;');
        assert.equal(await countFoundingSpotsLeft(), 1);

        const results = await Promise.all(
            users.rows.map(({ id }) => withTransaction((client) => claimFoundingNumber(client, id)))
        );
        assert.deepEqual(
            results.filter((n) => n !== null),
            [100]
        );
        assert.equal(results.filter((n) => n === null).length, 4);
        assert.equal(await countFoundingSpotsLeft(), 0);

        const winner = users.rows[results.indexOf(100)].id;
        assert.equal(
            await withTransaction((client) => claimFoundingNumber(client, winner)),
            null,
            'one number per planner'
        );
    });

    it("the dashboard's past/upcoming split follows APP_TIME_ZONE, not the database's date", async () => {
        const { todayIso } = await import('../../src/utils/today.js');
        const dbToday = (await app.pool.query('SELECT CURRENT_DATE::text AS d;')).rows[0].d;
        // One of these zones is on another date than the database at any moment (26 hours apart).
        const zone = ['Pacific/Kiritimati', 'Etc/GMT+12'].find((name) => todayIso(name) !== dbToday);
        const appToday = todayIso(zone);
        // The earlier of the two dates is in the past for one clock and today for the other.
        const date = appToday < dbToday ? appToday : dbToday;
        await app.pool.query(
            `WITH w AS (INSERT INTO weddings (name, wedding_date, planner_managed) VALUES ('Zone Couple', $1, true) RETURNING id)
             INSERT INTO wedding_members (wedding_id, user_id, role) SELECT w.id, u.id, 'owner' FROM w, users u WHERE u.email = 'paula@example.com';`,
            [date]
        );
        const planner = new TestClient(app.baseUrl);
        await planner.get('/login');
        await planner.post('/login', { email: 'paula@example.com', password: PASSWORD });
        const saved = process.env.APP_TIME_ZONE;
        process.env.APP_TIME_ZONE = zone;
        try {
            const upcoming = (await planner.get('/planner?when=upcoming')).body;
            const isUpcoming = date >= appToday;
            assert.equal(
                /<h3 class="card-title">Zone Couple<\/h3>/.test(upcoming),
                isUpcoming,
                `${zone} ${appToday} vs db ${dbToday}`
            );
            const past = (await planner.get('/planner?when=past')).body;
            assert.equal(/<h3 class="card-title">Zone Couple<\/h3>/.test(past), !isUpcoming);
        } finally {
            if (saved === undefined) delete process.env.APP_TIME_ZONE;
            else process.env.APP_TIME_ZONE = saved;
        }
    });
});
