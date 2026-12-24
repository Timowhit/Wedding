import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const PASSWORD = 'correct horse battery';
const PAST = '2020-01-15';
const FUTURE = '2099-06-01';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('invoices and client payments', { skip: skipWithoutDb }, () => {
    let app;
    let planner;
    let client;
    let viewer;
    let weddingId;
    let invoiceId;
    const q = (sql, params) => app.pool.query(sql, params);
    const count = async (table, where = 'TRUE', params = []) =>
        (await q(`SELECT count(*)::int AS n FROM ${table} WHERE ${where};`, params)).rows[0].n;

    const invite = async (role) => {
        await planner.get('/settings');
        const before = new Set(
            [...(await planner.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1])
        );
        await planner.post('/settings/invites', { email: '', role });
        return [...(await planner.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)]
            .map((m) => m[1])
            .find((token) => !before.has(token));
    };
    const join = async (person, token) => {
        await person.get(`/invite/${token}`);
        await person.post(`/invite/${token}/accept`);
    };

    before(async () => {
        app = await startTestApp();
        planner = new TestClient(app.baseUrl);
        await planner.get('/register?as=planner');
        await planner.post('/register', {
            as: 'planner',
            name: 'Pat',
            email: 'pat@example.com',
            business_name: 'Pat Plans',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        await planner.get('/planner');
        await planner.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: '' });
        weddingId = (await q(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).rows[0].id;
        const clientToken = await invite('client');
        const viewerToken = await invite('viewer');
        client = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await join(client, clientToken);
        viewer = await registeredClient(app.baseUrl, 'Vic', 'vic@example.com');
        await join(viewer, viewerToken);
    });
    after(() => app?.close());

    it('a planner keeps service packages in their library; couples have none', async () => {
        await planner.get('/library');
        const bad = await planner.post('/library/packages', { name: '', description: '', price: 'abc' });
        assert.equal(bad.status, 400);
        await planner.post('/library/packages', {
            name: 'Full planning',
            description: 'From the first meeting to the last dance',
            price: '6000'
        });
        await planner.post('/library/packages', { name: 'Day-of coordination', description: '', price: '1800.50' });
        const library = textOf((await planner.get('/library')).body);
        assert.match(library, /Full planning/);
        assert.match(library, /\$6,000\.00/);
        assert.match(library, /\$1,800\.50/);

        await client.get('/library');
        assert.doesNotMatch((await client.get('/library')).body, /action="\/library\/packages"/);
        const refused = await client.post('/library/packages', { name: 'Sneaky', description: '', price: '1' });
        assert.notEqual(refused.status, 200);
        assert.equal(await count('service_packages', `name = 'Sneaky'`), 0);
    });

    it('the planner starts an invoice from a package, numbered per planner', async () => {
        const packageId = (await q(`SELECT id FROM service_packages WHERE name = 'Full planning';`)).rows[0].id;
        await planner.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        const list = await planner.get('/invoices');
        assert.equal(list.status, 200);
        const created = await planner.post('/invoices', {
            title: 'Wedding planning',
            package_id: packageId,
            issued_on: '2027-01-05'
        });
        invoiceId = (await q(`SELECT id FROM invoices WHERE title = 'Wedding planning';`)).rows[0].id;
        assert.equal(created.location, `/invoices/${invoiceId}`);
        const page = textOf((await planner.get(`/invoices/${invoiceId}`)).body);
        assert.match(page, /INV-0001/);
        assert.match(page, /Full planning/);
        assert.match(page, /\$6,000\.00/);

        await planner.post('/invoices', { title: 'Extras', package_id: '', issued_on: '2027-01-06' });
        assert.match(textOf((await planner.get('/invoices')).body), /INV-0002/);
    });

    it('lines, a deposit-and-installments schedule, payments and refunds give the balance', async () => {
        const base = `/invoices/${invoiceId}`;
        await planner.post(`${base}/lines`, {
            description: 'Rehearsal coordination',
            quantity: '2',
            unit_price: '150'
        });
        const zero = await planner.post(`${base}/installments`, { label: 'Deposit', amount: '0', due_on: PAST });
        assert.equal(zero.status, 400);
        await planner.post(`${base}/installments`, { label: 'Deposit', amount: '1500', due_on: PAST });
        await planner.post(`${base}/installments`, { label: 'Final balance', amount: '4800', due_on: FUTURE });
        await planner.post(`${base}/payments`, {
            kind: 'payment',
            amount: '1000',
            received_on: '2027-01-10',
            method: 'bank',
            note: 'Wire'
        });
        await planner.post(`${base}/payments`, {
            kind: 'refund',
            amount: '100',
            received_on: '2027-01-12',
            method: 'bank',
            note: ''
        });
        const page = textOf((await planner.get(base)).body);
        assert.match(page, /Total \$6,300\.00/);
        assert.match(page, /Paid \$900\.00/);
        assert.match(page, /Balance \$5,400\.00/);
        assert.match(page, /Overdue/);
        assert.match(page, /Refund/);
        assert.match(page, /INV-0001-R1/);

        const listing = textOf((await planner.get('/invoices')).body);
        assert.match(listing, /\$5,400\.00/);
    });

    it('one discount per invoice comes off the subtotal; the couple cannot set it (CLD-035)', async () => {
        const base = `/invoices/${invoiceId}`;
        const bad = await planner.post(`${base}/discount`, { discount_kind: 'percent', discount_value: '150' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /value="150"/, 'what was typed is kept');
        assert.match(textOf(bad.body), /Enter a percentage above 0 and up to 100/);

        await planner.post(`${base}/discount`, { discount_kind: 'percent', discount_value: '10' });
        let page = textOf((await planner.get(base)).body);
        assert.match(page, /Subtotal \$6,300\.00/);
        assert.match(page, /Discount \(10%\) −\$630\.00/);
        assert.match(page, /Total \$5,670\.00/);
        assert.match(page, /Balance \$4,770\.00/);
        assert.match(textOf((await planner.get(`${base}/print`)).body), /Discount \(10%\) −\$630\.00/);

        const refused = await client.post(`${base}/discount`, { discount_kind: 'amount', discount_value: '6300' });
        assert.equal(refused.status, 302);
        const row = (await q(`SELECT discount_kind, discount_value FROM invoices WHERE id = $1;`, [invoiceId])).rows[0];
        assert.deepEqual(row, { discount_kind: 'percent', discount_value: '10.00' }, 'clients cannot change it');

        await planner.post(`${base}/discount`, { discount_kind: 'percent', discount_value: '12.5' });
        assert.match(textOf((await planner.get(base)).body), /Discount \(12\.5%\) −\$787\.50/);
        await planner.post(`${base}/discount`, { discount_kind: 'amount', discount_value: '' });
        page = textOf((await planner.get(base)).body);
        assert.doesNotMatch(page, /Subtotal/, 'no discount, no subtotal row');
        assert.match(page, /Total \$6,300\.00/, 'taking it off restores the total');
    });

    it('the couple sees invoices and receipts read-only; viewers and couples without a planner do not', async () => {
        await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        const page = await client.get(`/invoices/${invoiceId}`);
        assert.equal(page.status, 200);
        assert.match(textOf(page.body), /Balance \$5,400\.00/);
        assert.doesNotMatch(page.body, /<form method="post" action="\/invoices/);
        assert.match((await client.get('/')).body, /href="\/invoices"/, 'in the couple’s menu');

        const paymentId = (await q(`SELECT id FROM invoice_payments WHERE kind = 'payment';`)).rows[0].id;
        const receipt = await client.get(`/invoices/${invoiceId}/payments/${paymentId}/receipt`);
        assert.equal(receipt.status, 200);
        assert.match(textOf(receipt.body), /INV-0001-R1/);
        assert.match(textOf(receipt.body), /Pat Plans/);
        assert.match(textOf(receipt.body), /\$1,000\.00/);
        const print = await client.get(`/invoices/${invoiceId}/print`);
        assert.equal(print.status, 200);
        assert.match(textOf(print.body), /Cora & Ben/);

        const refused = await client.post(`/invoices/${invoiceId}/payments`, {
            kind: 'payment',
            amount: '5400',
            received_on: '2027-01-20',
            method: 'card',
            note: ''
        });
        assert.equal(refused.status, 302);
        assert.equal(await count('invoice_payments'), 2, 'clients cannot record payments');

        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        assert.equal((await viewer.get('/invoices')).status, 404);
        assert.equal((await viewer.get(`/invoices/${invoiceId}`)).status, 404);

        const couple = await registeredClient(app.baseUrl, 'Dee', 'dee@example.com');
        assert.equal((await couple.get('/invoices')).status, 404, 'only planner weddings have invoices');
        assert.equal((await couple.get(`/invoices/${invoiceId}`)).status, 404);
    });

    it('an assistant editor issues invoices in the planner’s name and number sequence', async () => {
        const assistantToken = await invite('editor');
        const assistant = await registeredClient(app.baseUrl, 'Al', 'al@example.com');
        await join(assistant, assistantToken);
        await assistant.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        await assistant.post('/invoices', { title: 'Assistant extras', package_id: '', issued_on: '2027-01-07' });
        const row = (await q(`SELECT id, number FROM invoices WHERE title = 'Assistant extras';`)).rows[0];
        assert.equal(row.number, 3, 'next in the planner’s own sequence, not the assistant’s');
        const page = textOf((await assistant.get(`/invoices/${row.id}`)).body);
        assert.match(page, /From Pat Plans/);
        await assistant.post(`/invoices/${row.id}/delete`, {});
    });

    it('viewers do not see invoice entries in the activity log; the couple does', async () => {
        assert.doesNotMatch((await viewer.get('/activity')).body, /INV-0001/);
        assert.match((await client.get('/activity')).body, /INV-0001/);
    });

    it('a deleted payment’s receipt number is never given to another payment', async () => {
        const base = `/invoices/${invoiceId}`;
        const payment = { kind: 'payment', amount: '5', received_on: '2027-01-15', method: 'cash', note: '' };
        await planner.post(`${base}/payments`, payment);
        const third = (await q(`SELECT id FROM invoice_payments WHERE receipt_no = 3;`)).rows[0].id;
        await planner.post(`${base}/payments/${third}/delete`, {});
        await planner.post(`${base}/payments`, payment);
        const numbers = (await q(`SELECT receipt_no FROM invoice_payments ORDER BY receipt_no;`)).rows;
        assert.deepEqual(
            numbers.map((r) => r.receipt_no),
            [1, 2, 4]
        );
        const fourth = (await q(`SELECT id FROM invoice_payments WHERE receipt_no = 4;`)).rows[0].id;
        await planner.post(`${base}/payments/${fourth}/delete`, {});
    });

    it('a planner whose plan ended still reads invoices but records nothing', async () => {
        await q(`UPDATE users SET trial_ends_at = now() - interval '1 day' WHERE email = 'pat@example.com';`);
        process.env.STRIPE_SECRET_KEY = 'sk_test_x';
        process.env.STRIPE_WEBHOOK_SECRET = 'whsec_x';
        for (const plan of ['SOLO', 'PROFESSIONAL', 'AGENCY']) {
            for (const interval of ['MONTH', 'YEAR']) process.env[`STRIPE_PRICE_${plan}_${interval}`] = 'price_x';
        }
        try {
            assert.equal((await planner.get(`/invoices/${invoiceId}`)).status, 200);
            await planner.post(`/invoices/${invoiceId}/payments`, {
                kind: 'payment',
                amount: '10',
                received_on: '2027-02-01',
                method: 'cash',
                note: ''
            });
            assert.equal(await count('invoice_payments'), 2);
        } finally {
            for (const key of Object.keys(process.env).filter((k) => k.startsWith('STRIPE_'))) delete process.env[key];
            await q(`UPDATE users SET trial_ends_at = now() + interval '14 days' WHERE email = 'pat@example.com';`);
        }
    });

    it('the couple is reminded of an overdue installment in their morning email', async () => {
        const { findReminderDigest } = await import('../../src/models/reminders.js');
        const coraId = (await q(`SELECT id FROM users WHERE email = 'cora@example.com';`)).rows[0].id;
        const digest = await findReminderDigest(coraId, '2027-02-01', { days: 7, kinds: ['invoices'] });
        assert.equal(digest.length, 1);
        assert.deepEqual(
            digest[0].invoices.map((i) => [i.number, i.label, i.owed, i.overdue]),
            [['INV-0001', 'Deposit', 600, true]]
        );
    });

    it('a receipt shows the balance after its own payment, not today’s (CLD-036)', async () => {
        const first = (
            await q(`SELECT id FROM invoice_payments WHERE invoice_id = $1 AND receipt_no = 1;`, [invoiceId])
        ).rows[0].id;
        const receipt = textOf((await planner.get(`/invoices/${invoiceId}/payments/${first}/receipt`)).body);
        // $6,300 less the $1,000 of R1; the $100 refund (R2) came later and is left out.
        assert.match(receipt, /Balance \$5,300\.00/);
        assert.match(textOf((await planner.get(`/invoices/${invoiceId}`)).body), /Balance \$5,400\.00/);
    });

    it('two lines added at once cannot pass the limit (CLD-036)', async () => {
        const base = `/invoices/${invoiceId}`;
        const have = await count('invoice_lines', 'invoice_id = $1', [invoiceId]);
        await q(
            `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price)
             SELECT $1, 'Filler ' || n, 1, 1 FROM generate_series(1, $2::int) n;`,
            [invoiceId, 50 - have - 1]
        );
        await planner.get(base);
        const line = (n) =>
            planner.post(`${base}/lines`, { description: `Racer ${n}`, quantity: '1', unit_price: '1' });
        await Promise.all([line(1), line(2), line(3)]);
        assert.equal(await count('invoice_lines', 'invoice_id = $1', [invoiceId]), 50);
        await q(
            `DELETE FROM invoice_lines WHERE invoice_id = $1 AND (description LIKE 'Filler %' OR description LIKE 'Racer %');`,
            [invoiceId]
        );
    });

    it('a refund above what was paid is refused, and an overpayment is flagged (CLD-036)', async () => {
        const base = `/invoices/${invoiceId}`;
        await planner.get(base);
        const refund = { kind: 'refund', amount: '900.01', received_on: '2027-01-20', method: 'bank', note: '' };
        const refused = await planner.post(`${base}/payments`, refund);
        assert.equal(refused.status, 400);
        assert.match(
            textOf(refused.body),
            /A refund can’t be more than what was paid and not yet refunded \(\$900\.00\)/
        );
        assert.match(refused.body, /id="payment-amount"[^>]*value="900.01"/);
        assert.equal(await count('invoice_payments', `invoice_id = $1 AND amount = 900.01`, [invoiceId]), 0);

        const big = await planner.post(`${base}/payments`, { ...refund, kind: 'payment', amount: '6000' });
        assert.equal(big.location, base);
        assert.match(textOf((await planner.get(base)).body), /Paid \$600\.00 more than the total\./);
        const extra = (await q(`SELECT id FROM invoice_payments WHERE invoice_id = $1 AND amount = 6000;`, [invoiceId]))
            .rows[0].id;
        await planner.post(`${base}/payments/${extra}/delete`, {});
        assert.doesNotMatch(textOf((await planner.get(base)).body), /more than the total/);
    });

    it('deleting an item that is not there is not found, not "void" (CLD-036)', async () => {
        const gone = '00000000-0000-4000-8000-000000000000';
        for (const kind of ['lines', 'installments', 'payments']) {
            assert.equal((await planner.post(`/invoices/${invoiceId}/${kind}/${gone}/delete`, {})).status, 404, kind);
        }
    });

    it('an invoice with payments is voided, not deleted; one without can be deleted', async () => {
        const blocked = await planner.post(`/invoices/${invoiceId}/delete`, {});
        assert.equal(blocked.location, `/invoices/${invoiceId}`);
        assert.equal(await count('invoices', 'id = $1', [invoiceId]), 1);

        await planner.post(`/invoices/${invoiceId}/void`, { reason: 'Wedding cancelled' });
        const page = textOf((await planner.get(`/invoices/${invoiceId}`)).body);
        assert.match(page, /Void/);
        assert.match(page, /Wedding cancelled/);
        assert.match(page, /Balance \$0\.00/);

        const extras = (await q(`SELECT id FROM invoices WHERE title = 'Extras';`)).rows[0].id;
        assert.equal((await planner.post(`/invoices/${extras}/delete`, {})).location, '/invoices');
        assert.equal(await count('invoices', 'id = $1', [extras]), 0);
        // The activity log names the deleted invoice (CLD-011).
        const extrasNumber = (await planner.get('/activity')).body.match(/Invoice (INV-\d+) deleted\./);
        assert.ok(extrasNumber, 'the log names the deleted invoice');

        const missing = await planner.get('/invoices/00000000-0000-4000-8000-000000000000');
        assert.equal(missing.status, 404);
    });

    it('a refund recorded by mistake on a void invoice can be deleted; nothing else can (CLD-036)', async () => {
        const base = `/invoices/${invoiceId}`;
        await planner.get(base);
        await planner.post(`${base}/payments`, {
            kind: 'refund',
            amount: '50',
            received_on: '2027-02-01',
            method: 'bank',
            note: 'Typo'
        });
        const mistake = (
            await q(`SELECT id FROM invoice_payments WHERE invoice_id = $1 AND note = 'Typo';`, [invoiceId])
        ).rows[0].id;
        const page = (await planner.get(base)).body;
        assert.match(page, new RegExp(`action="${base}/payments/${mistake}/delete"`));
        const payment = (
            await q(`SELECT id FROM invoice_payments WHERE invoice_id = $1 AND receipt_no = 1;`, [invoiceId])
        ).rows[0].id;
        assert.doesNotMatch(page, new RegExp(`action="${base}/payments/${payment}/delete"`), 'payments stay on record');

        assert.equal((await planner.post(`${base}/payments/${mistake}/delete`, {})).location, base);
        assert.equal(await count('invoice_payments', 'id = $1', [mistake]), 0);
        await planner.post(`${base}/payments/${payment}/delete`, {});
        assert.equal(await count('invoice_payments', 'id = $1', [payment]), 1);
        assert.match(textOf((await planner.get(base)).body), /This invoice is void, so it can’t be changed\./);
        const line = (await q(`SELECT id FROM invoice_lines WHERE invoice_id = $1 LIMIT 1;`, [invoiceId])).rows[0].id;
        await planner.post(`${base}/lines/${line}/delete`, {});
        assert.equal(await count('invoice_lines', 'id = $1', [line]), 1);
    });

    it('an invoice is due 30 days after issue unless the planner picks a day, and reminders use it (CLD-036)', async () => {
        const { findReminderDigest } = await import('../../src/models/reminders.js');
        const coraId = (await q(`SELECT id FROM users WHERE email = 'cora@example.com';`)).rows[0].id;
        const early = await planner.post('/invoices', {
            title: 'Day-of extras',
            package_id: '',
            issued_on: '2027-03-01',
            due_on: '2027-02-27'
        });
        assert.equal(early.status, 400);
        assert.match(textOf(early.body), /can't be before the issue date/);
        assert.equal(await count('invoices', `title = 'Day-of extras'`), 0);

        await planner.post('/invoices', {
            title: 'Day-of extras',
            package_id: '',
            issued_on: '2027-03-01',
            due_on: ''
        });
        const id = (await q(`SELECT id FROM invoices WHERE title = 'Day-of extras';`)).rows[0].id;
        const stored = async () =>
            (await q(`SELECT to_char(due_on, 'YYYY-MM-DD') AS d FROM invoices WHERE id = $1;`, [id])).rows[0].d;
        assert.equal(await stored(), '2027-03-31');
        await planner.post(`/invoices/${id}/lines`, { description: 'Extra hour', quantity: '2', unit_price: '100' });
        assert.match(textOf((await planner.get(`/invoices/${id}`)).body), /Due on Wednesday, March 31, 2027/);

        const items = async (today) =>
            (await findReminderDigest(coraId, today, { days: 7, kinds: ['invoices'] }))
                .flatMap((w) => w.invoices)
                .filter((i) => i.title === 'Day-of extras')
                .map((i) => [i.label, i.owed, i.due_on, i.overdue]);
        assert.deepEqual(await items('2027-03-20'), [], 'not yet within the window');
        assert.deepEqual(await items('2027-03-28'), [['Day-of extras', 200, '2027-03-31', false]]);
        assert.deepEqual(await items('2027-04-02'), [['Day-of extras', 200, '2027-03-31', true]]);

        // The planner picks another day; clearing it again goes back to 30 days after issue.
        await planner.post(`/invoices/${id}/edit`, {
            title: 'Day-of extras',
            issued_on: '2027-03-01',
            due_on: '2027-04-15',
            notes: ''
        });
        assert.equal(await stored(), '2027-04-15');
        assert.deepEqual(await items('2027-04-02'), []);
        await planner.post(`/invoices/${id}/edit`, {
            title: 'Day-of extras',
            issued_on: '2027-03-10',
            due_on: '',
            notes: ''
        });
        assert.equal(await stored(), '2027-04-09');
    });

    it('an invoice keeps the issuer name and email it was issued with (CLD-036)', async () => {
        await q(
            `UPDATE users SET business_name = 'Renamed Co', email = 'new@example.com' WHERE email = 'pat@example.com';`
        );
        try {
            const page = textOf((await client.get(`/invoices/${invoiceId}`)).body);
            assert.match(page, /Pat Plans/);
            assert.match(page, /pat@example\.com/);
            assert.doesNotMatch(page, /Renamed Co/);
            // A new invoice is issued with the planner's details as they are now.
            await planner.post('/invoices', { title: 'After rename', package_id: '', issued_on: '2027-03-02' });
            const later = (await q(`SELECT issuer_name, issuer_email FROM invoices WHERE title = 'After rename';`))
                .rows[0];
            assert.deepEqual(later, { issuer_name: 'Renamed Co', issuer_email: 'new@example.com' });
        } finally {
            await q(
                `UPDATE users SET business_name = 'Pat Plans', email = 'pat@example.com' WHERE email = 'new@example.com';`
            );
        }
    });
    it('the planner decides whether assistants may void and delete invoices (CLD-056)', async () => {
        const assistantToken = await invite('editor');
        const assistant = await registeredClient(app.baseUrl, 'Ada', 'ada@example.com');
        await join(assistant, assistantToken);
        await assistant.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        await planner.post('/invoices', { title: 'Rights check', package_id: '', issued_on: '2027-04-01' });
        const id = (await q(`SELECT id FROM invoices WHERE title = 'Rights check';`)).rows[0].id;

        // On by default: the assistant sees the void and delete controls.
        assert.match((await assistant.get(`/invoices/${id}`)).body, new RegExp(`/invoices/${id}/void`));

        const settings = (await planner.get('/settings')).body;
        assert.match(settings, /name="assistants_void_invoices" value="on"[^>]*checked/);
        await planner.post('/settings/business', { business_name: 'Pat Plans', monthly_hours: '' });
        assert.doesNotMatch(
            (await planner.get('/settings')).body,
            /name="assistants_void_invoices" value="on"[^>]*checked/
        );

        const page = await assistant.get(`/invoices/${id}`);
        assert.doesNotMatch(page.body, new RegExp(`/invoices/${id}/(void|delete)`));
        assert.match(textOf(page.body), /Only the planner can void or delete this invoice/);
        const refused = await assistant.post(`/invoices/${id}/void`, { reason: 'Nope' });
        assert.equal(refused.location, `/invoices/${id}`);
        await assistant.post(`/invoices/${id}/delete`, {});
        const row = (await q(`SELECT voided_at FROM invoices WHERE id = $1;`, [id])).rows[0];
        assert.ok(row, 'not deleted');
        assert.equal(row.voided_at, null, 'not voided');
        // The assistant still writes invoices, and the planner still voids and deletes.
        await assistant.post(`/invoices/${id}/lines`, { description: 'Extra hour', quantity: '1', unit_price: '50' });
        assert.equal(await count('invoice_lines', 'invoice_id = $1', [id]), 1);
        assert.equal((await planner.post(`/invoices/${id}/delete`, {})).location, '/invoices');
        assert.equal(await count('invoices', 'id = $1', [id]), 0);

        await planner.post('/settings/business', {
            business_name: 'Pat Plans',
            monthly_hours: '',
            assistants_void_invoices: 'on'
        });
        await planner.post('/invoices', { title: 'Rights again', package_id: '', issued_on: '2027-04-01' });
        const again = (await q(`SELECT id FROM invoices WHERE title = 'Rights again';`)).rows[0].id;
        assert.equal((await assistant.post(`/invoices/${again}/delete`, {})).location, '/invoices');
    });

    it('invoices need Professional or Agency; on Solo the couple still reads them (CLD-056)', async () => {
        process.env.STRIPE_SECRET_KEY = 'sk_test_x';
        process.env.STRIPE_WEBHOOK_SECRET = 'whsec_x';
        for (const plan of ['SOLO', 'PROFESSIONAL', 'AGENCY']) {
            for (const interval of ['MONTH', 'YEAR']) process.env[`STRIPE_PRICE_${plan}_${interval}`] = 'price_x';
        }
        await q(
            `UPDATE users SET plan = 'solo', subscription_status = 'active', trial_ends_at = now() - interval '1 day'
             WHERE email = 'pat@example.com';`
        );
        try {
            const list = await planner.get('/invoices');
            assert.equal(list.location, '/billing');
            assert.match((await planner.get('/billing')).body, /Invoices are part of Professional and Agency/);
            const before = await count('invoices');
            await planner.post('/invoices', { title: 'On Solo', package_id: '', issued_on: '2027-04-01' });
            assert.equal(await count('invoices'), before);
            assert.equal((await client.get(`/invoices/${invoiceId}`)).status, 200);

            await q(`UPDATE users SET plan = 'professional' WHERE email = 'pat@example.com';`);
            assert.equal((await planner.get('/invoices')).status, 200);
        } finally {
            for (const key of Object.keys(process.env).filter((k) => k.startsWith('STRIPE_'))) delete process.env[key];
            await q(
                `UPDATE users SET plan = NULL, subscription_status = NULL, trial_ends_at = now() + interval '14 days'
                 WHERE email = 'pat@example.com';`
            );
        }
    });

    it('a planner bills in their own currency: new invoices copy it, old ones keep theirs (CLD-035)', async () => {
        const settings = (await planner.get('/settings')).body;
        assert.match(settings, /<option value="USD" selected>/, 'US dollars by default');
        const refused = await planner.post('/settings/business', {
            business_name: 'Pat Plans',
            monthly_hours: '',
            assistants_void_invoices: 'on',
            invoice_currency: 'XYZ'
        });
        assert.equal(refused.status, 400);
        await planner.post('/settings/business', {
            business_name: 'Pat Plans',
            monthly_hours: '',
            assistants_void_invoices: 'on',
            invoice_currency: 'EUR'
        });
        await planner.post('/invoices', { title: 'In euros', package_id: '', issued_on: '2027-05-01' });
        const euro = (await q(`SELECT id, currency FROM invoices WHERE title = 'In euros';`)).rows[0];
        assert.equal(euro.currency, 'EUR');
        await planner.post(`/invoices/${euro.id}/lines`, {
            description: 'Rehearsal',
            quantity: '1',
            unit_price: '750'
        });
        assert.match(textOf((await planner.get(`/invoices/${euro.id}`)).body), /€750\.00/);
        assert.match(textOf((await client.get(`/invoices/${euro.id}`)).body), /€750\.00/, 'the couple sees euros too');
        assert.match(
            textOf((await planner.get(`/invoices/${invoiceId}`)).body),
            /\$6,000\.00/,
            'old invoice unchanged'
        );
        const list = textOf((await planner.get('/invoices')).body);
        assert.match(list, /€750\.00/);
        assert.match(list, /INV-0001 Wedding planning \$6,300\.00/);

        // The business view adds up only euros and says what it left out.
        const business = textOf((await planner.get('/business')).body);
        assert.match(business, /invoices in other currencies are not counted here: these figures are in EUR\./);
        assert.doesNotMatch(business, /\$6,000/);
        // A planner who leaves the field out of the form keeps their currency.
        await planner.post('/settings/business', { business_name: 'Pat Plans', monthly_hours: '' });
        assert.equal(
            (await q(`SELECT invoice_currency FROM users WHERE email = 'pat@example.com';`)).rows[0].invoice_currency,
            'EUR'
        );
        await planner.post('/settings/business', {
            business_name: 'Pat Plans',
            monthly_hours: '',
            assistants_void_invoices: 'on',
            invoice_currency: 'USD'
        });
        assert.equal((await q(`SELECT currency FROM invoices WHERE id = $1;`, [euro.id])).rows[0].currency, 'EUR');
    });

    it('a void invoice keeps its discount and cannot be given a new one (CLD-035)', async () => {
        await planner.post('/invoices', { title: 'Discounted then voided', package_id: '', issued_on: '2027-02-01' });
        const id = (await q(`SELECT id FROM invoices WHERE title = 'Discounted then voided';`)).rows[0].id;
        await planner.post(`/invoices/${id}/lines`, { description: 'Styling', quantity: '1', unit_price: '400' });
        await planner.post(`/invoices/${id}/discount`, { discount_kind: 'amount', discount_value: '50' });
        await planner.post(`/invoices/${id}/void`, { reason: 'Cancelled' });
        const late = await planner.post(`/invoices/${id}/discount`, { discount_kind: 'amount', discount_value: '100' });
        assert.equal(late.status, 302);
        const row = (await q(`SELECT discount_value, voided_at FROM invoices WHERE id = $1;`, [id])).rows[0];
        assert.ok(row.voided_at, 'the invoice was voided');
        assert.equal(row.discount_value, '50.00');
    });

    it('a planner keeps named tax rates; a line copies one and the totals add it after the discount (CLD-035)', async () => {
        const bad = await planner.post('/library/tax-rates', { name: 'State sales tax', rate: '150' });
        assert.equal(bad.status, 400);
        assert.match(bad.body, /value="State sales tax"/, 'what was typed is kept');
        await planner.post('/library/tax-rates', { name: 'State sales tax', rate: '6.25' });
        const duplicate = await planner.post('/library/tax-rates', { name: 'state SALES tax', rate: '7' });
        assert.equal(duplicate.status, 400);
        assert.match(textOf((await planner.get('/library')).body), /State sales tax \(6\.25%\)/);
        const rateId = (await q(`SELECT id FROM tax_rates WHERE name = 'State sales tax';`)).rows[0].id;

        await planner.post('/invoices', { title: 'Taxed', package_id: '', issued_on: '2027-03-01' });
        const id = (await q(`SELECT id FROM invoices WHERE title = 'Taxed';`)).rows[0].id;
        assert.match((await planner.get(`/invoices/${id}`)).body, new RegExp(`<option value="${rateId}"`));
        await planner.post(`/invoices/${id}/lines`, {
            description: 'Florals',
            quantity: '1',
            unit_price: '200',
            tax_rate_id: rateId
        });
        await planner.post(`/invoices/${id}/lines`, { description: 'Advice', quantity: '1', unit_price: '100' });
        await planner.post(`/invoices/${id}/discount`, { discount_kind: 'amount', discount_value: '30' });
        // 30.00 off 300.00 shares 20.00 to Florals: 6.25% of 180.00 is 11.25.
        const page = textOf((await planner.get(`/invoices/${id}`)).body);
        assert.match(page, /Subtotal \$300\.00/);
        assert.match(page, /Discount −\$30\.00/);
        assert.match(page, /State sales tax \(6\.25%\) \$11\.25/);
        assert.match(page, /Total \$281\.25/);
        assert.match(textOf((await client.get(`/invoices/${id}`)).body), /Total \$281\.25/, 'the couple sees it too');

        // Deleting or renaming the rate later leaves the line as charged.
        await planner.post(`/library/tax-rates/${rateId}/delete`, {});
        assert.equal(await count('tax_rates', 'id = $1', [rateId]), 0);
        assert.match(textOf((await planner.get(`/invoices/${id}`)).body), /Total \$281\.25/);
        // A rate id that is not the issuing planner's own is refused and nothing is added.
        const gone = await planner.post(`/invoices/${id}/lines`, {
            description: 'Sneaky',
            quantity: '1',
            unit_price: '1',
            tax_rate_id: rateId
        });
        assert.equal(gone.status, 400);
        assert.equal(await count('invoice_lines', `description = 'Sneaky'`), 0);
        assert.doesNotMatch((await client.get('/library')).body, /action="\/library\/tax-rates"/);
        assert.notEqual((await client.post('/library/tax-rates', { name: 'Couple tax', rate: '5' })).status, 200);
        assert.equal(await count('tax_rates', `name = 'Couple tax'`), 0, 'couples have no tax rates');
    });

    it('another planner’s tax rate cannot be put on a line (CLD-035)', async () => {
        const other = new TestClient(app.baseUrl);
        await other.get('/register?as=planner');
        await other.post('/register', {
            as: 'planner',
            name: 'Oli',
            email: 'oli@example.com',
            business_name: 'Oli Events',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        await other.get('/library');
        await other.post('/library/tax-rates', { name: 'Oli tax', rate: '10' });
        const otherRate = (await q(`SELECT id FROM tax_rates WHERE name = 'Oli tax';`)).rows[0].id;
        const id = (await q(`SELECT id FROM invoices WHERE title = 'Taxed';`)).rows[0].id;
        const refused = await planner.post(`/invoices/${id}/lines`, {
            description: 'Borrowed tax',
            quantity: '1',
            unit_price: '10',
            tax_rate_id: otherRate
        });
        assert.equal(refused.status, 400);
        assert.equal(await count('invoice_lines', `description = 'Borrowed tax'`), 0);
        assert.equal((await planner.post(`/library/tax-rates/${otherRate}/delete`, {})).status, 404);
        assert.equal(await count('tax_rates', 'id = $1', [otherRate]), 1);
    });
});
