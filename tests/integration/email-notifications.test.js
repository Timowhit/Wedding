import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { TestClient, registeredClient, realFetch, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';
const WEBHOOK_SECRET = 'whsec_test_secret';
const STRIPE_ENV = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
    STRIPE_PRICE_SOLO_MONTH: 'price_solo_m',
    STRIPE_PRICE_SOLO_YEAR: 'price_solo_y',
    STRIPE_PRICE_PROFESSIONAL_MONTH: 'price_pro_m',
    STRIPE_PRICE_PROFESSIONAL_YEAR: 'price_pro_y',
    STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
    STRIPE_PRICE_AGENCY_YEAR: 'price_agency_y'
};
const DAY_MS = 24 * 60 * 60 * 1000;

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

const registerPlanner = async (baseUrl, name, email, businessName = '') => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: businessName,
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return client;
};

describe('event emails: inquiries, RSVPs, decisions, invoices and billing notices', { skip: skipWithoutDb }, () => {
    let app;
    let email; // services/email.js, the same module the app uses
    let notifications; // services/notifications.js
    let outbox;
    let pat; // planner
    let patId;
    let cora; // the couple, a client of Pat's wedding
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const logRows = (kind) => q(`SELECT * FROM email_log WHERE kind = $1 ORDER BY created_at, id;`, [kind]);
    /** Messages handed to the transport since the last reset, once background jobs have finished. */
    const sent = async () => {
        await email.settleEmails();
        return outbox;
    };

    const inviteToken = async (role) => {
        const tokensOn = async () =>
            new Set([...(await pat.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]));
        const before = await tokensOn();
        await pat.post('/settings/invites', { email: '', role });
        return [...(await tokensOn())].find((token) => !before.has(token));
    };

    before(async () => {
        app = await startTestApp({ ...STRIPE_ENV, APP_TIME_ZONE: 'America/Denver' });
        email = await import('../../src/services/email.js');
        notifications = await import('../../src/services/notifications.js');
        pat = await registerPlanner(app.baseUrl, 'Pat', 'pat@example.com', 'Pat <b>Plans</b>');
        patId = (await one(`SELECT id FROM users WHERE email = 'pat@example.com';`)).id;
        await pat.get('/planner');
        await pat.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: '' });
        weddingId = (await one(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).id;
        const token = await inviteToken('client');
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await cora.get(`/invite/${token}`);
        await cora.post(`/invite/${token}/accept`);
    });
    beforeEach(() => {
        outbox = [];
        email.setEmailTransport(async (message) => {
            outbox.push(message);
        });
    });
    afterEach(async () => {
        await email.settleEmails();
        email.setEmailTransport(null);
    });
    after(() => app?.close());

    describe('new inquiries (CLD-026)', () => {
        const inquiry = (fields) => ({
            name: 'Sam <script>alert(1)</script>',
            email: 'sam@example.com',
            phone: '555 0100',
            wedding_date: '2031-09-20',
            guests: '120',
            budget: '',
            message: 'Private message',
            fp_extra: '',
            ...fields
        });
        const formPath = async () =>
            (await pat.get('/leads')).body.match(/https?:\/\/[^"<\s]+(\/inquire\/[A-Za-z0-9_-]+)/)?.[1];

        it('the planner is emailed when an inquiry arrives, with only what they need and no raw HTML', async () => {
            await pat.post('/leads/form', { action: 'on' });
            const path = await formPath();
            const visitor = new TestClient(app.baseUrl);
            await visitor.get(path);
            const response = await visitor.post(path, inquiry());
            assert.equal(response.status, 302);

            const [message] = await sent();
            assert.equal(outbox.length, 1);
            assert.equal(message.to, 'pat@example.com');
            assert.equal(message.subject, 'New inquiry from Sam <script>alert(1)</script>');
            assert.doesNotMatch(message.html, /<script>/, 'names are escaped in the HTML body');
            assert.match(message.html, /Sam &lt;script&gt;/);
            const lead = await one(`SELECT id FROM leads WHERE email = 'sam@example.com';`);
            assert.match(message.text, new RegExp(`http://planner\\.test/leads/${lead.id}`));
            assert.match(message.text, /Guests: 120/);
            assert.doesNotMatch(
                message.text,
                /Private message|555 0100|sam@example\.com/,
                'contact details stay in the app'
            );
            assert.match(message.text, /http:\/\/planner\.test\/settings/, 'says where to turn it off');

            const [row] = (await logRows('inquiry')).rows;
            assert.equal(row.status, 'sent');
            assert.equal(row.user_id, patId);
            assert.equal(row.ref_id, lead.id);
            assert.ok(row.sent_at);
        });

        it('a bot caught by the trap field, and a planner who turned these off, get no email', async () => {
            const path = await formPath();
            const visitor = new TestClient(app.baseUrl);
            await visitor.get(path);
            await visitor.post(path, inquiry({ name: 'Bot', fp_extra: 'http://spam.example' }));
            assert.equal((await sent()).length, 0);

            await pat.get('/settings');
            const saved = await pat.post('/settings/notifications', { notify_rsvps: 'on', notify_decisions: 'on' });
            assert.equal(saved.location, '/settings#card-notifications');
            assert.deepEqual((await one(`SELECT notify_kinds FROM users WHERE id = $1;`, [patId])).notify_kinds, [
                'rsvps',
                'decisions'
            ]);
            await visitor.get(path);
            await visitor.post(path, inquiry({ name: 'Quiet couple', email: 'quiet@example.com' }));
            assert.ok(await one(`SELECT id FROM leads WHERE email = 'quiet@example.com';`), 'the lead is still saved');
            assert.equal((await sent()).length, 0);

            const page = (await pat.get('/settings')).body;
            assert.doesNotMatch(page, /name="notify_inquiries" value="on" checked/);
            assert.match(page, /name="notify_rsvps" value="on" checked/);
            await pat.post('/settings/notifications', {
                notify_inquiries: 'on',
                notify_rsvps: 'on',
                notify_decisions: 'on'
            });
        });

        it('a couple is never offered inquiry emails, and saving keeps the hidden choice as it was', async () => {
            const page = (await cora.get('/settings')).body;
            assert.match(page, /name="notify_rsvps"/);
            assert.doesNotMatch(page, /name="notify_inquiries"/);
            await cora.post('/settings/notifications', { notify_rsvps: 'on', notify_inquiries: 'off' });
            assert.deepEqual(
                (await one(`SELECT notify_kinds FROM users WHERE email = 'cora@example.com';`)).notify_kinds,
                ['inquiries', 'rsvps']
            );
        });
    });

    describe('RSVPs', () => {
        let link;
        before(async () => {
            await q(`INSERT INTO guests (wedding_id, name, plus_one) VALUES ($1, 'Maria Lopez', '');`, [weddingId]);
            await pat.get('/guests');
            await pat.post('/guests/rsvp-links');
            link = `/rsvp/${(await one(`SELECT rsvp_token FROM guests WHERE name = 'Maria Lopez';`)).rsvp_token}`;
        });
        const answer = async (fields) => {
            const guest = new TestClient(app.baseUrl);
            await guest.get(link);
            return guest.post(link, {
                attending: 'yes',
                meal: '',
                diet: '',
                accessibility: '',
                plus_one: '',
                ...fields
            });
        };

        it("the wedding's owner (the planner) hears when a guest answers; the couple and the guest list stay private", async () => {
            const response = await answer({ plus_one: 'Jorge' });
            assert.equal(response.status, 302);
            const messages = await sent();
            assert.deepEqual(
                messages.map((m) => m.to),
                ['pat@example.com'],
                'only owners, not clients'
            );
            assert.equal(messages[0].subject, 'Maria Lopez is coming to Cora & Ben');
            assert.match(messages[0].text, /Bringing: Jorge/);
            assert.ok(
                messages[0].text.includes(`http://planner.test/wedding/${weddingId}/go?to=/guests`),
                'the button opens this wedding first (CLD-050)'
            );
            const [row] = (await logRows('rsvp')).rows;
            assert.equal(row.wedding_id, weddingId);
        });

        it('editing the meal sends nothing; changing the answer sends again', async () => {
            await answer({ meal: 'Fish', plus_one: 'Jorge' });
            assert.equal((await sent()).length, 0);
            await answer({ attending: 'no' });
            const messages = await sent();
            assert.equal(messages.length, 1);
            assert.equal(messages[0].subject, 'Maria Lopez can’t come to Cora & Ben');
        });

        it('a planner whose language is Spanish gets it in Spanish', async () => {
            await q(`UPDATE users SET language = 'es' WHERE id = $1;`, [patId]);
            try {
                await answer({ attending: 'yes' });
                const [message] = await sent();
                assert.equal(message?.subject, 'Maria Lopez viene a Cora & Ben');
            } finally {
                await q(`UPDATE users SET language = 'en' WHERE id = $1;`, [patId]);
            }
        });

        describe('one summary a day instead (CLD-050)', () => {
            const chooseMode = async (mode) => {
                await pat.get('/settings');
                const response = await pat.post('/settings/notifications', {
                    notify_inquiries: 'on',
                    notify_rsvps: 'on',
                    notify_decisions: 'on',
                    rsvp_mode: mode
                });
                assert.equal(response.status, 302);
            };
            const sinceSwitch = async () =>
                (await one(`SELECT rsvp_digest_sent_at FROM users WHERE id = $1;`, [patId])).rsvp_digest_sent_at;
            after(() => chooseMode('each'));

            it('every RSVP email is the default, and the page offers both', async () => {
                assert.equal(
                    (await one(`SELECT rsvp_email_mode FROM users WHERE id = $1;`, [patId])).rsvp_email_mode,
                    'each'
                );
                const page = (await pat.get('/settings')).body;
                assert.match(page, /name="rsvp_mode" value="each"[^>]*checked/);
                assert.match(page, /name="rsvp_mode" value="daily"/);
            });

            it('a person on the summary gets no email per answer; the summary lists them once', async () => {
                await chooseMode('daily');
                assert.ok(await sinceSwitch(), 'the summary starts from the switch');
                await answer({ attending: 'yes', plus_one: 'Jorge' });
                assert.equal((await sent()).length, 0, 'no email per answer');

                const now = new Date(Date.now() + 1000);
                const first = await notifications.runRsvpDigests({ now });
                assert.deepEqual(first, { sent: 1, failed: 0, configured: true });
                const [message] = await sent();
                assert.equal(message.to, 'pat@example.com');
                assert.equal(message.subject, '1 new RSVP answer');
                assert.match(message.text, /Maria Lopez is coming to Cora & Ben/);
                assert.match(message.text, /Bringing: Jorge/);
                assert.ok(
                    message.text.includes(`http://planner.test/wedding/${weddingId}/go?to=/guests`),
                    'one wedding: the button opens it'
                );
                assert.equal((await sinceSwitch()).getTime(), now.getTime());

                outbox.length = 0;
                const again = await notifications.runRsvpDigests({ now: new Date(now.getTime() + DAY_MS) });
                assert.equal(again.sent, 0, 'nothing new, nothing sent');
                assert.equal((await sent()).length, 0);
            });

            it('answers from before the switch are never repeated', async () => {
                await chooseMode('each');
                await answer({ attending: 'no' });
                assert.equal((await sent()).length, 1, 'told straight away');
                outbox.length = 0;
                await chooseMode('daily');
                assert.equal((await notifications.runRsvpDigests({ now: new Date(Date.now() + 1000) })).sent, 0);
            });

            it('a failed summary is kept for the next run; a trial account or archived wedding gets none', async () => {
                await answer({ attending: 'yes' });
                email.setEmailTransport(async () => {
                    throw new Error('timeout');
                });
                const now = new Date(Date.now() + 1000);
                assert.equal((await notifications.runRsvpDigests({ now })).failed, 1);
                email.setEmailTransport(async (message) => {
                    outbox.push(message);
                });
                const later = new Date(now.getTime() + 1000);
                await q(`UPDATE weddings SET archived_at = NOW() WHERE id = $1;`, [weddingId]);
                try {
                    assert.equal((await notifications.runRsvpDigests({ now: later })).sent, 0, 'archived');
                } finally {
                    await q(`UPDATE weddings SET archived_at = NULL WHERE id = $1;`, [weddingId]);
                }
                const retried = await notifications.runRsvpDigests({ now: later });
                assert.equal(retried.sent, 1, 'the failed one goes out on the next run');
                assert.match((await sent())[0].text, /Maria Lopez is coming/);
            });

            it('several weddings: one summary, and the button opens the app', async () => {
                // The runs above looked a little ahead; start this one from the last summary.
                await q(`UPDATE users SET rsvp_digest_sent_at = NOW() - INTERVAL '1 second' WHERE id = $1;`, [patId]);
                await pat.post('/planner/weddings', { name: 'Dee & Eli', wedding_date: '' });
                const other = (await one(`SELECT id FROM weddings WHERE name = 'Dee & Eli';`)).id;
                await q(
                    `INSERT INTO guests (wedding_id, name, rsvp, rsvp_answered_at) VALUES ($1, 'Ola', 'Declined', NOW());`,
                    [other]
                );
                await answer({ attending: 'yes' });
                const result = await notifications.runRsvpDigests({ now: new Date(Date.now() + 1000) });
                assert.equal(result.sent, 1);
                const [message] = await sent();
                assert.equal(message.subject, '2 new RSVP answers');
                assert.match(message.text, /Ola can’t come to Dee & Eli/);
                assert.ok(!message.text.includes('/go?to='), 'no single wedding to open');
            });

            it('an unknown choice keeps the current one', async () => {
                await chooseMode('weekly');
                assert.equal(
                    (await one(`SELECT rsvp_email_mode FROM users WHERE id = $1;`, [patId])).rsvp_email_mode,
                    'daily'
                );
            });
        });
    });

    describe('answered decisions', () => {
        it('the planner who asked is told the couple sent it back, with their comment', async () => {
            await pat.get('/decisions');
            await pat.post('/decisions', { title: 'Pick the cake', details: '', due_date: '' });
            const { id } = await one(`SELECT id FROM decisions WHERE title = 'Pick the cake';`);
            assert.equal((await sent()).length, 0, 'asking sends nothing');

            await cora.get('/decisions');
            await cora.post(`/decisions/${id}/answer`, { status: 'changes_requested', comment: 'Less sugar' });
            const [message] = await sent();
            assert.equal(outbox.length, 1);
            assert.equal(message.to, 'pat@example.com');
            assert.equal(message.subject, 'Cora sent back “Pick the cake” (Cora & Ben)');
            assert.match(message.text, /Their comment: Less sugar/);
        });

        it("an approval that adds checklist tasks says how many, in the planner's language (CLD-073)", async () => {
            const template = await one(
                `INSERT INTO templates (user_id, kind, name, items)
                 VALUES ($1, 'checklist', 'Cake tasks', $2::jsonb) RETURNING id;`,
                [patId, JSON.stringify([{ text: 'Book the tasting' }, { text: 'Order the cake stand' }])]
            );
            const ask = async (title) => {
                await pat.get('/decisions');
                await pat.post('/decisions', { title, details: '', due_date: '', on_approve_template_id: template.id });
                return (await one('SELECT id FROM decisions WHERE title = $1;', [title])).id;
            };
            const approve = async (id) => {
                await cora.get('/decisions');
                await cora.post(`/decisions/${id}/answer`, { status: 'approved', comment: '' });
                return (await sent()).at(-1);
            };

            const english = await approve(await ask('Pick the cake flavour'));
            assert.equal(english.subject, 'Cora approved “Pick the cake flavour” (Cora & Ben)');
            assert.match(english.text, /2 tasks from “Cake tasks” were added to the checklist\./);

            // Tasks already on the checklist are skipped, so clear them to add both again.
            await q('DELETE FROM checklist_tasks WHERE wedding_id = $1;', [weddingId]);
            await q(`UPDATE users SET language = 'es' WHERE id = $1;`, [patId]);
            try {
                const spanish = await approve(await ask('Pick the cake topper'));
                assert.match(spanish.text, /Se añadieron 2 tareas de «Cake tasks» a la lista de tareas\./);
            } finally {
                await q(`UPDATE users SET language = 'en' WHERE id = $1;`, [patId]);
            }
        });

        it('someone answering their own question is not emailed about it', async () => {
            const ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
            await ana.get('/decisions');
            await ana.post('/decisions', { title: 'Our own question', details: '', due_date: '' });
            const { id } = await one(`SELECT id FROM decisions WHERE title = 'Our own question';`);
            await ana.get('/decisions');
            await ana.post(`/decisions/${id}/answer`, { status: 'approved', comment: '' });
            assert.equal((await sent()).length, 0);
        });
    });

    describe('invoices to clients (CLD-034)', () => {
        let invoiceId;
        before(async () => {
            await pat.get('/invoices');
            await pat.post('/invoices', { title: 'Planning fee', issued_on: '2030-01-10', notes: '', package_id: '' });
            invoiceId = (await one(`SELECT id FROM invoices WHERE title = 'Planning fee';`)).id;
        });

        it('an empty invoice is not sent', async () => {
            await pat.get(`/invoices/${invoiceId}`);
            await pat.post(`/invoices/${invoiceId}/send`);
            assert.equal((await sent()).length, 0);
            assert.match(
                textOf((await pat.get(`/invoices/${invoiceId}`)).body),
                /Add a line to INV-\d+ before sending it/
            );
        });

        it('the planner emails it to the clients, replies go to the planner, and the page lists the send', async () => {
            await pat.post(`/invoices/${invoiceId}/lines`, {
                description: 'Full planning',
                quantity: '1',
                unit_price: '2500'
            });
            await pat.post(`/invoices/${invoiceId}/installments`, {
                label: 'Deposit',
                amount: '500',
                due_on: '2099-02-01'
            });
            const response = await pat.post(`/invoices/${invoiceId}/send`);
            assert.equal(response.location, `/invoices/${invoiceId}`);
            const messages = await sent();
            assert.deepEqual(
                messages.map((m) => m.to),
                ['cora@example.com']
            );
            const [message] = messages;
            assert.match(message.subject, /^Invoice INV-\d+ from Pat <b>Plans<\/b>$/);
            assert.doesNotMatch(message.html, /<b>Plans/, 'the business name is escaped');
            assert.equal(message.headers['Reply-To'], 'pat@example.com');
            assert.match(message.text, /Total: \$2,500\.00/);
            assert.match(message.text, /Still to pay: \$2,500\.00/);
            assert.match(message.text, /Next payment: \$500\.00, due/);
            assert.match(message.text, new RegExp(`/invoices/${invoiceId}`));

            const page = textOf((await pat.get(`/invoices/${invoiceId}`)).body);
            assert.match(page, /emailed to 1 client/);
            assert.match(page, /Sent to cora@example\.com on/);
            assert.doesNotMatch(
                textOf((await cora.get(`/invoices/${invoiceId}`)).body),
                /Sent to cora@example\.com|Email invoice to clients/,
                'clients see neither the button nor the history'
            );
        });

        it('a client cannot send it, and nobody from another wedding can', async () => {
            await cora.get(`/invoices/${invoiceId}`);
            const refused = await cora.post(`/invoices/${invoiceId}/send`);
            assert.equal(refused.location, `/invoices/${invoiceId}`);
            assert.match(textOf((await cora.get(`/invoices/${invoiceId}`)).body), /Only the planner changes invoices/);
            const other = await registerPlanner(app.baseUrl, 'Oli', 'oli@example.com');
            await other.get('/planner');
            await other.post('/planner/weddings', { name: 'Other wedding', wedding_date: '' });
            await other.get('/invoices');
            assert.equal((await other.post(`/invoices/${invoiceId}/send`)).status, 404);
            assert.equal((await sent()).length, 0);
        });

        it('a failed delivery is logged without the error text and the planner is told to try again', async () => {
            email.setEmailTransport(async () => {
                const error = new Error('550 mailbox cora@example.com unavailable');
                error.responseCode = 550;
                throw error;
            });
            await pat.get(`/invoices/${invoiceId}`);
            await pat.post(`/invoices/${invoiceId}/send`);
            assert.match(textOf((await pat.get(`/invoices/${invoiceId}`)).body), /could not be emailed/);
            const failed = (await logRows('invoice')).rows.at(-1);
            assert.equal(failed.status, 'failed');
            assert.equal(failed.error, '550');
            assert.match(
                textOf((await pat.get(`/invoices/${invoiceId}`)).body),
                /Could not be sent to cora@example\.com/
            );
        });

        it('without email set up, nothing is sent and the page says to print instead', async () => {
            email.setEmailTransport(null);
            const page = textOf((await pat.get(`/invoices/${invoiceId}`)).body);
            assert.match(page, /Email is not set up on this site yet/);
            await pat.post(`/invoices/${invoiceId}/send`);
            assert.match(textOf((await pat.get(`/invoices/${invoiceId}`)).body), /was not sent/);
        });

        it('a wedding with no client yet, and a void invoice, are refused', async () => {
            await pat.get('/planner');
            await pat.post('/planner/weddings', { name: 'Solo couple', wedding_date: '' });
            const solo = (await one(`SELECT id FROM weddings WHERE name = 'Solo couple';`)).id;
            await pat.post('/wedding/switch', { wedding_id: solo, return_to: '/' });
            await pat.get('/invoices');
            await pat.post('/invoices', {
                title: 'Lonely invoice',
                issued_on: '2030-01-10',
                notes: '',
                package_id: ''
            });
            const lonely = (await one(`SELECT id FROM invoices WHERE title = 'Lonely invoice';`)).id;
            await pat.post(`/invoices/${lonely}/lines`, { description: 'Fee', quantity: '1', unit_price: '10' });
            await pat.post(`/invoices/${lonely}/send`);
            assert.match(textOf((await pat.get(`/invoices/${lonely}`)).body), /No client has joined this wedding yet/);
            await pat.post(`/invoices/${lonely}/void`, { reason: '' });
            await pat.post(`/invoices/${lonely}/send`);
            assert.equal((await sent()).length, 0);
        });
    });

    describe('billing notices (CLD-019)', () => {
        const sendWebhook = async (event) => {
            const body = JSON.stringify(event);
            const t = Math.floor(Date.now() / 1000);
            const v1 = createHmac('sha256', WEBHOOK_SECRET).update(`${t}.${body}`).digest('hex');
            const response = await realFetch(`${app.baseUrl}/billing/webhook`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` },
                body
            });
            return response.status;
        };
        let created = Math.floor(Date.now() / 1000);
        const subscriptionEvent = (id, status, type = 'customer.subscription.updated') => ({
            id,
            type,
            created: (created += 1),
            data: {
                object: {
                    id: 'sub_pat',
                    customer: 'cus_pat',
                    status,
                    cancel_at_period_end: false,
                    metadata: { user_id: patId },
                    items: { data: [{ current_period_end: 1893456000, price: { id: 'price_pro_m' } }] }
                }
            }
        });

        it('a payment that starts failing sends one email; Stripe repeating it sends no more', async () => {
            assert.equal(await sendWebhook(subscriptionEvent('evt_1', 'active', 'customer.subscription.created')), 200);
            assert.equal((await sent()).length, 0, 'subscribing sends nothing');
            await sendWebhook(subscriptionEvent('evt_2', 'past_due'));
            await sendWebhook(subscriptionEvent('evt_2', 'past_due'));
            await sendWebhook(subscriptionEvent('evt_3', 'past_due'));
            const messages = await sent();
            assert.equal(messages.length, 1);
            assert.equal(messages[0].to, 'pat@example.com');
            assert.equal(messages[0].subject, 'Your Forever Planner payment didn’t go through');
            assert.match(messages[0].text, /http:\/\/planner\.test\/billing/);
            assert.match(messages[0].text, /about your own Forever Planner account, so it can’t be turned off/);
        });

        it('a paid subscription that ends sends one email', async () => {
            await sendWebhook(subscriptionEvent('evt_4', 'active'));
            await sendWebhook(subscriptionEvent('evt_5', 'canceled', 'customer.subscription.deleted'));
            await sendWebhook(subscriptionEvent('evt_6', 'canceled', 'customer.subscription.deleted'));
            const messages = await sent();
            assert.equal(messages.length, 1);
            assert.equal(messages[0].subject, 'Your Forever Planner subscription has ended');
        });

        it('the daily run tells planners whose trial ends within 3 days, once per trial', async () => {
            const now = new Date('2031-03-10T15:00:00Z');
            const soon = await registerPlanner(app.baseUrl, 'Sol', 'sol@example.com');
            const later = await registerPlanner(app.baseUrl, 'Lou', 'lou@example.com');
            assert.ok(soon && later);
            await q(`UPDATE users SET trial_ends_at = $2 WHERE email = $1;`, [
                'sol@example.com',
                new Date(now.getTime() + 2 * DAY_MS)
            ]);
            await q(`UPDATE users SET trial_ends_at = $2 WHERE email = $1;`, [
                'lou@example.com',
                new Date(now.getTime() + 5 * DAY_MS)
            ]);
            // A playground trial planner: its address is made up and never written to.
            await q(`UPDATE users SET is_trial = true, trial_ends_at = $1 WHERE email = 'oli@example.com';`, [
                new Date(now.getTime() + DAY_MS)
            ]);

            const first = await notifications.runTrialNotices({ now });
            assert.deepEqual(first, { sent: 1, failed: 0, configured: true });
            assert.deepEqual(
                outbox.map((m) => [m.to, m.subject]),
                [['sol@example.com', 'Your Forever Planner trial ends on Wednesday, March 12, 2031']]
            );
            const again = await notifications.runTrialNotices({ now: new Date(now.getTime() + DAY_MS) });
            assert.equal(again.sent, 0, 'one email per trial, however often the job runs');
        });

        it('a failed billing email gives its dedupe key back so the next run can retry', async () => {
            const now = new Date('2031-04-10T15:00:00Z');
            await q(`UPDATE users SET trial_ends_at = $2 WHERE email = $1;`, [
                'lou@example.com',
                new Date(now.getTime() + DAY_MS)
            ]);
            email.setEmailTransport(async () => {
                throw new Error('timeout');
            });
            assert.equal((await notifications.runTrialNotices({ now })).failed, 1);
            email.setEmailTransport(async (message) => {
                outbox.push(message);
            });
            assert.equal((await notifications.runTrialNotices({ now })).sent, 1);
        });
    });

    describe('links that open one wedding (CLD-050)', () => {
        const link = (to) => `/wedding/${weddingId}/go?to=${to}`;

        it('asks before switching from another open wedding, then goes straight there', async () => {
            await pat.get('/planner');
            await pat.post('/planner/weddings', { name: 'Other Couple', wedding_date: '' });
            const otherId = (await one(`SELECT id FROM weddings WHERE name = 'Other Couple';`)).id;
            await pat.get('/planner');
            await pat.post(`/planner/weddings/${otherId}/open`);

            const ask = await pat.get(link('/guests'));
            assert.equal(ask.status, 200, 'a link from anywhere does not switch by itself');
            const page = textOf(ask.body);
            assert.match(page, /This link is for “Cora & Ben”/);
            assert.match(page, /You have “Other Couple” open now/);
            assert.match(textOf((await pat.get('/')).body), /Other Couple/, 'still on the other wedding');

            await pat.get(link('/guests'));
            const switched = await pat.post('/wedding/switch', { wedding_id: weddingId, return_to: '/guests' });
            assert.equal(switched.location, '/guests');
            const again = await pat.get(link('/guests'));
            assert.equal(again.status, 302);
            assert.equal(again.location, '/guests');
        });

        it('another site cannot switch it with a POST, and an outside target goes home', async () => {
            const forged = new TestClient(app.baseUrl);
            forged.cookies = new Map(pat.cookies);
            const refused = await forged.post('/wedding/switch', { wedding_id: weddingId, return_to: '/guests' });
            assert.equal(refused.status, 403, 'no CSRF token, no switch');
            assert.equal((await pat.get(link('//evil.example/x'))).location, '/');
            assert.equal((await pat.get(link('https://evil.example/'))).location, '/');
        });

        it('someone who is not a member, or signed out, gets nothing', async () => {
            const stranger = await registerPlanner(app.baseUrl, 'Stan', 'stan@example.com');
            const refused = await stranger.get(link('/guests'));
            assert.equal(refused.location, '/');
            assert.doesNotMatch(textOf((await stranger.get('/')).body), /Cora & Ben/);
            assert.equal((await stranger.get('/wedding/not-a-uuid/go?to=/guests')).location, '/');
            const signedOut = await new TestClient(app.baseUrl).get(link('/guests'));
            assert.equal(signedOut.location, '/login');
        });
    });

    it('invites go through the same log', async () => {
        await pat.get('/settings');
        await pat.post('/settings/invites', { email: 'helper@example.com', role: 'editor' });
        const messages = await sent();
        assert.equal(messages.at(-1).to, 'helper@example.com');
        const [row] = (await logRows('invite')).rows;
        assert.equal(row.status, 'sent');
        assert.equal(row.to_email, 'helper@example.com');
    });
});
