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

describe('business view (CLD-071)', { skip: skipWithoutDb }, () => {
    let app;
    let pia;
    let quinn;
    let piaId;
    let quinnId;
    const today = todayIso();
    const thisMonth = today.slice(0, 7);
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const idOf = async (email) => (await one(`SELECT id FROM users WHERE email = $1;`, [email])).id;

    /** A wedding owned by `ownerId`, run by a planner or not, with other members added. */
    const wedding = async (ownerId, name, date, { plannerManaged = true, archived = false, members = [] } = {}) => {
        const { id } = await one(
            `INSERT INTO weddings (name, wedding_date, planner_managed, archived_at)
             VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END) RETURNING id;`,
            [name, date, plannerManaged, archived]
        );
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'owner');`, [id, ownerId]);
        for (const [userId, role] of members)
            await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, $3);`, [id, userId, role]);
        return id;
    };
    let invoiceNumber = 100;
    /** An invoice of one line; payments are [kind, amount, received_on]. */
    const invoiceOf = async (
        weddingId,
        issuerId,
        amount,
        issuedOn,
        { payments = [], installments = [], voided = false } = {}
    ) => {
        invoiceNumber += 1;
        const { id } = await one(
            `INSERT INTO invoices (wedding_id, issuer_id, number, title, issued_on, due_on, voided_at)
             VALUES ($1, $2, $3, 'Planning', $4, $4::date + 30, CASE WHEN $5 THEN now() END) RETURNING id;`,
            [weddingId, issuerId, invoiceNumber, issuedOn, voided]
        );
        await q(
            `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price) VALUES ($1, 'Fee', 1, $2);`,
            [id, amount]
        );
        for (const [index, [kind, paid, on]] of payments.entries())
            await q(
                `INSERT INTO invoice_payments (invoice_id, receipt_no, kind, amount, received_on, method)
                 VALUES ($1, $2, $3, $4, $5, 'bank');`,
                [id, index + 1, kind, paid, on]
            );
        for (const [due, owed] of installments)
            await q(
                `INSERT INTO invoice_installments (invoice_id, label, amount, due_on) VALUES ($1, 'Part', $2, $3);`,
                [id, owed, due]
            );
        return id;
    };

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        quinn = await registerPlanner(app.baseUrl, 'Quinn', 'quinn@example.com');
        piaId = await idOf('pia@example.com');
        quinnId = await idOf('quinn@example.com');
    });
    after(() => app?.close());

    it('a new planner sees zeros and empty sections, in the planner menu', async () => {
        const page = await pia.get('/business');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Your business/);
        assert.match(text, /Invoiced this month \$0\.00/);
        assert.match(text, /No lead has been booked or lost since/);
        assert.match(text, /0 leads to follow up/);
        assert.match(text, /No wedding needs attention right now\./);
        assert.match(page.body, /href="\/business"/, 'listed in the menu');
        assert.doesNotMatch(page.body, /business\.[a-zA-Z]+/, 'no missing key');
    });

    it('money comes from the invoices of weddings the planner runs, archived ones included', async () => {
        const own = await wedding(piaId, 'Ada and Ben', plusDays(today, 90));
        const archived = await wedding(piaId, 'Old Couple', plusDays(today, -400), { archived: true });
        await invoiceOf(own, piaId, 1000, `${thisMonth}-01`, {
            payments: [
                ['payment', '400.10', `${thisMonth}-01`],
                ['refund', '0.05', `${thisMonth}-01`]
            ],
            installments: [[plusDays(today, -1), 800]]
        });
        await invoiceOf(own, piaId, 777, `${thisMonth}-01`, { voided: true });
        await invoiceOf(archived, piaId, 250, `${shiftMonth(thisMonth, -1)}-15`, {
            payments: [['payment', '250', `${shiftMonth(thisMonth, -1)}-20`]]
        });

        // Not Pia's money: Quinn's own wedding, and Quinn's wedding where Pia is only an editor.
        const theirs = await wedding(quinnId, 'Quinn Client', plusDays(today, 40));
        await invoiceOf(theirs, quinnId, 5000, today, { payments: [['payment', '5000', today]] });
        const shared = await wedding(quinnId, 'Shared Couple', plusDays(today, 20), { members: [[piaId, 'editor']] });
        await invoiceOf(shared, quinnId, 3000, today, { installments: [[plusDays(today, -3), 3000]] });
        // A couple's own wedding that Pia owns but does not run as planner has no planner revenue.
        const personal = await wedding(piaId, 'Pia Personal', null, { plannerManaged: false });
        await invoiceOf(personal, piaId, 999, today);

        const text = textOf((await pia.get('/business')).body);
        assert.match(text, /Invoiced this month \$1,000\.00/);
        assert.match(text, /Collected this month \$400\.05/);
        assert.match(text, /Still owed to you \$599\.95/, 'the void invoice owes nothing');
        assert.match(text, /Overdue \$399\.95/);
        assert.doesNotMatch(text, /\$5,000|\$3,000|\$999/);
        if (shiftMonth(thisMonth, -1).slice(0, 4) === thisMonth.slice(0, 4)) {
            assert.match(text, /Invoiced this year \$1,250\.00/, 'the archived wedding counts in revenue');
        }
    });

    it('pipeline counts only the planner’s own leads, and conversion only recent ones', async () => {
        const lead = (userId, stage, { followUp = null, createdDaysAgo = 0 } = {}) =>
            q(
                `INSERT INTO leads (user_id, name, stage, follow_up_on, created_at)
                 VALUES ($1, 'Lead', $2, $3, now() - make_interval(days => $4));`,
                [userId, stage, followUp, createdDaysAgo]
            );
        await lead(piaId, 'booked');
        await lead(piaId, 'lost');
        await lead(piaId, 'lost');
        await lead(piaId, 'booked', { createdDaysAgo: 400 }); // too old for the conversion rate
        await lead(piaId, 'inquiry', { followUp: today });
        await lead(piaId, 'proposal', { followUp: plusDays(today, -2) });
        await lead(piaId, 'contract', { followUp: plusDays(today, 1) });
        await lead(quinnId, 'booked');
        await lead(quinnId, 'inquiry', { followUp: today });

        const page = await pia.get('/business');
        const text = textOf(page.body);
        assert.match(text, /33% of the leads you decided since .+ were booked \(1 booked, 2 lost\)\./);
        assert.match(text, /2 leads to follow up/);
        assert.match(text, /Booked 2 /, 'the stage table counts every lead');
        assert.match(text, /Inquiry 1 /);
    });

    it('workload and risk cover current weddings, shared ones too, but not archived or vendor ones', async () => {
        const soon = await wedding(piaId, 'Cleo and Dan', plusDays(today, 10));
        await q(`INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, 'Book band', $2);`, [
            soon,
            plusDays(today, -1)
        ]);
        await q(`INSERT INTO decisions (wedding_id, title, due_date) VALUES ($1, 'Menu', $2);`, [
            soon,
            plusDays(today, -1)
        ]);
        await q(`INSERT INTO budget_limits (wedding_id, total) VALUES ($1, 100);`, [soon]);
        await q(
            `INSERT INTO budget_items (wedding_id, name, category, amount) VALUES ($1, 'Cake', 'Catering', 150.5);`,
            [soon]
        );
        const { id: vendorId } = await one(
            `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Bloom', 'Florist', 'Booked') RETURNING id;`,
            [soon]
        );
        await q(`INSERT INTO vendor_payments (wedding_id, vendor_id, amount, due_date) VALUES ($1, $2, 10, $3);`, [
            soon,
            vendorId,
            plusDays(today, -2)
        ]);
        const shared = (await one(`SELECT id FROM weddings WHERE name = 'Shared Couple';`)).id;
        await q(`INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, 'Seat plan', $2);`, [
            shared,
            plusDays(today, -4)
        ]);
        const archived = await wedding(piaId, 'Archived Trouble', plusDays(today, 5), { archived: true });
        await q(`INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, 'Old task', $2);`, [
            archived,
            plusDays(today, -1)
        ]);
        const vendored = await wedding(quinnId, 'Vendor Gig', plusDays(today, 5));
        const gig = await one(
            `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Pia Plans', 'Planner', 'Booked') RETURNING id;`,
            [vendored]
        );
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) VALUES ($1, $2, 'vendor', $3);`, [
            vendored,
            piaId,
            gig.id
        ]);
        await q(`INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, 'Their task', $2);`, [
            vendored,
            plusDays(today, -1)
        ]);

        const page = await pia.get('/business');
        const text = textOf(page.body);
        assert.match(
            text,
            /Cleo and Dan .*Wedding in 10 days Overdue tasks: 1 Decisions past their due date: 1 Overdue vendor payments: 1 Committed over the budget by \$60\.50/
        );
        assert.match(
            text,
            /Shared Couple .*Wedding in 20 days Overdue tasks: 1/,
            'a wedding Pia helps on is in her workload'
        );
        assert.doesNotMatch(text, /Client installments overdue: \$3,000/, 'the shared wedding’s invoices are Quinn’s');
        assert.match(text, /Ada and Ben .*Client installments overdue: \$399\.95/);
        assert.match(text, /Pia Personal .*No wedding date yet/);
        assert.doesNotMatch(text.slice(text.indexOf('Weddings at risk')), /Archived Trouble|Vendor Gig|Quinn Client/);
        assert.match(page.body, new RegExp(`action="/planner/weddings/${soon}/open"`));

        // Capacity: this month's row counts the weddings dated this month, archived and vendor ones left out.
        const { n } = await one(
            `SELECT COUNT(*)::int AS n FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
             WHERE wm.user_id = $1 AND wm.role <> 'vendor' AND w.archived_at IS NULL
               AND to_char(w.wedding_date, 'YYYY-MM') = $2;`,
            [piaId, thisMonth]
        );
        const monthLabel = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(
            new Date(`${thisMonth}-01T00:00:00Z`)
        );
        const capacity = textOf(page.body.slice(page.body.indexOf(`id="ahead-${thisMonth}"`)));
        assert.match(capacity, new RegExp(`^ ?id="ahead-${thisMonth}"> ${monthLabel} , Weddings: ${n} `));
    });

    it('hours this month are the planner’s own', async () => {
        // A wedding they both work on, so each logs time on it as a member would.
        const mine = (await one(`SELECT id FROM weddings WHERE name = 'Shared Couple';`)).id;
        await q(`INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes) VALUES ($1, $2, $3, 90);`, [
            mine,
            piaId,
            today
        ]);
        await q(`INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes) VALUES ($1, $2, $3, 600);`, [
            mine,
            quinnId,
            today
        ]);
        assert.match(textOf((await pia.get('/business')).body), /You logged 1h 30m in/);
    });

    it('another planner sees none of it', async () => {
        const text = textOf((await quinn.get('/business')).body);
        assert.doesNotMatch(text, /Ada and Ben|Cleo and Dan|Pia Personal|\$1,000\.00/);
        assert.match(text, /Invoiced this month \$8,000\.00/, 'Quinn’s own two invoices');
    });

    it('couples, signed-out visitors and the planner’s collaborators get no business view', async () => {
        const cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        const coraId = await idOf('cora@example.com');
        const runBy = await one(`SELECT id FROM weddings WHERE name = 'Ada and Ben';`);
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'client');`, [
            runBy.id,
            coraId
        ]);
        assert.equal((await cora.get('/business')).status, 404, 'a couple account is not a planner');
        assert.doesNotMatch((await cora.get('/')).body, /href="\/business"/);
        const visitor = await new TestClient(app.baseUrl).get('/business');
        assert.equal(visitor.status, 302);
        assert.match(visitor.location, /^\/login/);
    });

    it('labels in every language, with no missing key', async () => {
        for (const [lang, heading] of Object.entries({ es: 'Tu negocio', fr: 'Votre activité', pt: 'Seu negócio' })) {
            await pia.post('/language', { language: lang, return_to: '/business' });
            const page = textOf((await pia.get('/business')).body);
            assert.match(page, new RegExp(heading), lang);
            assert.doesNotMatch(page, /business\.[a-zA-Z]+/, `${lang}: no missing key`);
        }
        await pia.post('/language', { language: 'en', return_to: '/business' });
    });
});
