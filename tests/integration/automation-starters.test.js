import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMATION_LIMIT, AUTOMATION_STARTERS } from '../../src/constants.js';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-102: ready-made automations. Off until a planner turns one on; then an ordinary rule.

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

describe('ready-made automations (REQ-102)', { skip: skipWithoutDb }, () => {
    let app;
    const q = (sql, params) => app.pool.query(sql, params);
    const register = async (name) => {
        const client = new TestClient(app.baseUrl);
        const email = `${name.toLowerCase()}@example.com`;
        await client.get('/register?as=planner');
        await client.post('/register', { as: 'planner', name, email, password: PASSWORD, confirm_password: PASSWORD });
        const { rows } = await q('SELECT id FROM users WHERE email = $1;', [email]);
        return { client, id: rows[0].id };
    };
    const rulesOf = async (id) =>
        (
            await q(
                `SELECT a.name, a.trigger, a.filter_value, a.enabled, t.name AS template, t.items
                 FROM automations a JOIN templates t ON t.id = a.template_id WHERE a.user_id = $1
                 ORDER BY a.created_at, a.id;`,
                [id]
            )
        ).rows;
    const turnOn = async (client, starter) => {
        await client.get('/automations');
        return client.post('/automations/ready-made', { starter });
    };

    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('offers all of them to a new planner, adds one with its tasks and stops offering it', async () => {
        const { client, id } = await register('Ivy');
        const page = await client.get('/automations');
        assert.match(page.body, /Ready-made automations/);
        assert.match(page.body, /Turn on all 5/);
        assert.match(page.body, /Write the family photo list/);
        assert.deepEqual(await rulesOf(id), [], 'nothing is on by itself');

        assert.equal((await turnOn(client, 'photographer')).location, '/automations');
        const rules = await rulesOf(id);
        assert.equal(rules.length, 1);
        assert.equal(rules[0].filter_value, 'Photographer');
        assert.equal(rules[0].enabled, true);
        assert.deepEqual(rules[0].items[1], {
            text: 'Write the family photo list',
            category: 'Photography',
            daysBefore: 30
        });
        const after = await client.get('/automations');
        assert.match(after.body, /“Photographer booked” is on/);
        assert.match(after.body, /Turn on all 4/);
        assert.doesNotMatch(after.body, /name="starter" value="photographer"/);

        // Sent again (a second tab), or a made-up name: nothing changes.
        for (const starter of ['photographer', 'nope', '']) await turnOn(client, starter);
        assert.equal((await rulesOf(id)).length, 1);
    });

    it('turns all of them on once, also when the button is pressed twice', async () => {
        const { client, id } = await register('Jo');
        await client.get('/automations');
        await Promise.all([1, 2].map(() => client.post('/automations/ready-made', { starter: 'all' })));
        const rules = await rulesOf(id);
        assert.deepEqual(
            rules.map((rule) => rule.filter_value).sort(),
            AUTOMATION_STARTERS.map((s) => s.category).sort()
        );
        assert.doesNotMatch((await client.get('/automations')).body, /Ready-made automations/);
    });

    it('adds dated tasks when that kind of vendor is booked in a client wedding, and no others', async () => {
        const { client, id } = await register('Kit');
        await turnOn(client, 'all');
        await client.get('/planner');
        await client.post('/planner/weddings', { name: 'Ana & Luis', wedding_date: '2031-06-14' });
        const { rows } = await q('SELECT wedding_id FROM wedding_members WHERE user_id = $1;', [id]);
        await client.get('/planner');
        await client.post(`/planner/weddings/${rows[0].wedding_id}/open`);
        await client.get('/vendors');
        await client.post('/vendors', { name: 'Bloom', category: 'Florist', status: 'Booked' });
        const starterTexts = (await rulesOf(id)).flatMap((rule) => rule.items.map((item) => item.text));
        const added = await q(
            `SELECT text, to_char(due_date, 'YYYY-MM-DD') AS due FROM checklist_tasks
             WHERE wedding_id = $1 AND text = ANY($2) ORDER BY due_date, text;`,
            [rows[0].wedding_id, starterTexts]
        );
        assert.deepEqual(
            added.rows.map((task) => task.due),
            ['2031-02-14', '2031-03-16', '2031-05-15', '2031-06-04']
        );
    });

    it('keeps a template that already has the name, respects the limit, and stores the planner’s language', async () => {
        const { client, id } = await register('Lou');
        const own = [{ text: 'My own step', category: 'Venue', daysBefore: 5 }];
        await q(
            `INSERT INTO templates (user_id, kind, name, items) VALUES ($1, 'checklist', 'Venue booked', $2::jsonb);`,
            [id, JSON.stringify(own)]
        );
        await turnOn(client, 'venue');
        assert.deepEqual((await rulesOf(id))[0].items, own);

        await q(
            `INSERT INTO automations (user_id, name, trigger, template_id)
             SELECT $1, 'Rule ' || n, 'vendor_booked', (SELECT id FROM templates WHERE user_id = $1)
             FROM generate_series(1, $2::int) n;`,
            [id, AUTOMATION_LIMIT - 2]
        );
        await turnOn(client, 'all');
        assert.equal((await rulesOf(id)).length, AUTOMATION_LIMIT);

        const mia = await register('Mia');
        await mia.client.get('/planner');
        await mia.client.post('/language', { language: 'es' });
        await turnOn(mia.client, 'florist');
        assert.equal((await rulesOf(mia.id))[0].name, 'Florista reservado');
    });

    it('is closed to couples, visitors and the Solo plan', async () => {
        const couple = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await couple.get('/');
        assert.equal((await couple.post('/automations/ready-made', { starter: 'all' })).status, 404);

        const { client, id } = await register('Sol');
        const saved = Object.fromEntries(Object.keys(STRIPE_ENV).map((key) => [key, process.env[key]]));
        Object.assign(process.env, STRIPE_ENV);
        try {
            await q(
                `UPDATE users SET plan = 'solo', subscription_status = 'active', trial_ends_at = NOW() - INTERVAL '1 day'
                 WHERE id = $1;`,
                [id]
            );
            await client.get('/planner');
            assert.equal((await client.post('/automations/ready-made', { starter: 'all' })).location, '/billing');
        } finally {
            for (const [key, value] of Object.entries(saved)) {
                if (value === undefined) delete process.env[key];
                else process.env[key] = value;
            }
        }
        assert.deepEqual(await rulesOf(id), []);
    });
});
