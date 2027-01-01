import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('money change history (REQ-115)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let vik;
    let flo;
    let oli;
    let weddingId;
    let vendorId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const clear = () => q('DELETE FROM money_changes;');
    /** Every recorded change, oldest first, as "subject|name|field|before|after|who". */
    const recorded = async () =>
        (
            await q(
                `SELECT subject, name, field, COALESCE(old_amount::text, old_date::text) AS before,
                        COALESCE(new_amount::text, new_date::text) AS after, actor_name
                 FROM money_changes WHERE wedding_id = $1 ORDER BY created_at, id;`,
                [weddingId]
            )
        ).rows.map((r) => [r.subject, r.name, r.field, r.before, r.after, r.actor_name].map((v) => v ?? '-').join('|'));
    const history = async (client = ana) => textOf((await client.get('/budget/history')).body);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        oli = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        vendorId = (
            await one(
                `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Bloom & Co', 'Flowers', 'Booked') RETURNING id;`,
                [weddingId]
            )
        ).id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, vendorId]
        );
        for (const client of [vik, flo])
            await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('starts empty, with a link from the budget and the activity log', async () => {
        assert.match(await history(), /No changes yet/);
        assert.match((await ana.get('/budget')).body, /href="\/budget\/history"/);
        assert.match((await ana.get('/activity')).body, /href="\/budget\/history"/);
    });

    it('the budget limit: old and new value, and nothing when it is saved unchanged', async () => {
        await ana.post('/budget/limit', { total: '10000' });
        await ana.post('/budget/limit', { total: '10,000.00' });
        await ana.post('/budget/limit', { total: '12500.50' });
        assert.deepEqual(await recorded(), [
            'budget_limit|-|amount|-|10000.00|Ana',
            'budget_limit|-|amount|10000.00|12500.50|Ana'
        ]);
        const page = await history();
        assert.match(page, /Total budget changed from \$10,000\.00 to \$12,500\.50 Ana/);
        assert.match(page, /Total budget set to \$10,000\.00/);
    });

    it('expenses: added, corrected and removed; a new name alone is not a money change', async () => {
        await clear();
        await ana.post('/budget/expenses', { name: 'Cake', category: 'Catering', amount: '40' });
        const { id } = await one(`SELECT id FROM budget_items WHERE name = 'Cake';`);
        const edit = (name, amount) => ana.post(`/budget/expenses/${id}/edit`, { name, category: 'Catering', amount });
        await edit('Wedding cake', '40.00');
        await edit('Wedding cake', '45');
        await ana.post(`/budget/expenses/${id}/delete`);
        assert.deepEqual(await recorded(), [
            'expense|Cake|amount|-|40.00|Ana',
            'expense|Wedding cake|amount|40.00|45.00|Ana',
            'expense|Wedding cake|amount|45.00|-|Ana'
        ]);
    });

    it('category plans: set, kept from "what if", cleared, and gone with the category', async () => {
        await clear();
        await ana.get('/budget');
        const { id } = await one(`SELECT id FROM budget_categories WHERE wedding_id = $1 AND builtin_key = 'Venue';`, [
            weddingId
        ]);
        await ana.post(`/budget/categories/${id}/plan`, { planned: '5000' });
        await ana.post('/budget/what-if', { [`plan_${id}`]: '6000' });
        await ana.post(`/budget/categories/${id}/plan`, { planned: '' });
        await ana.post('/budget/categories', { name: 'Favours', planned: '100' });
        const favours = await one(`SELECT id FROM budget_categories WHERE name = 'Favours';`);
        await ana.post(`/budget/categories/${favours.id}/delete`);
        assert.deepEqual(await recorded(), [
            'category_plan|Venue|amount|-|5000.00|Ana',
            'category_plan|Venue|amount|5000.00|6000.00|Ana',
            'category_plan|Venue|amount|6000.00|-|Ana',
            'category_plan|Favours|amount|-|100.00|Ana',
            'category_plan|Favours|amount|100.00|-|Ana'
        ]);
    });

    it('contracts and payments: amounts, due dates and paid dates', async () => {
        await clear();
        await ana.post(`/vendors/${vendorId}/contract`, { contract_total: '2000' });
        await ana.post(`/vendors/${vendorId}/contract`, { contract_total: '2000', contract_includes: 'Arch' });
        await ana.post(`/vendors/${vendorId}/contract`, { contract_total: '2400' });
        await ana.post(`/vendors/${vendorId}/payments`, { label: 'Deposit', amount: '500', due_date: '2027-03-01' });
        const { id } = await one(`SELECT id FROM vendor_payments WHERE vendor_id = $1;`, [vendorId]);
        await ana.post(`/payments/${id}/edit`, { label: 'Deposit', amount: '600', due_date: '2027-03-15' });
        await ana.post(`/payments/${id}/edit`, {
            label: 'Deposit',
            amount: '600',
            due_date: '2027-03-15',
            paid_on: '2027-03-10'
        });
        // Marking a paid payment paid again keeps its date, so nothing changed.
        await ana.post(`/payments/${id}/paid`, { paid: '1' });
        await ana.post(`/payments/${id}/paid`, { paid: '0' });
        await ana.post(`/payments/${id}/delete`);
        assert.deepEqual(await recorded(), [
            'contract|-|amount|-|2000.00|Ana',
            'contract|-|amount|2000.00|2400.00|Ana',
            'payment|Deposit|amount|-|500.00|Ana',
            'payment|Deposit|amount|500.00|600.00|Ana',
            'payment|Deposit|due_date|2027-03-01|2027-03-15|Ana',
            'payment|Deposit|paid_on|-|2027-03-10|Ana',
            'payment|Deposit|paid_on|2027-03-10|-|Ana',
            'payment|Deposit|amount|600.00|-|Ana'
        ]);
        const page = await history();
        assert.match(page, /Contract Bloom & Co: changed from \$2,000\.00 to \$2,400\.00/);
        assert.match(page, /Deposit, Bloom & Co, due date: changed from .*Mar.* to .*Mar/);
    });

    it('accepting a proposal at its amount records the new contract total', async () => {
        await clear();
        const { id } = await one(
            `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, amount) VALUES ($1, $2, 'Full day', 3000) RETURNING id;`,
            [weddingId, vendorId]
        );
        await ana.get(`/vendors/${vendorId}`);
        await ana.post(`/proposals/${id}/status`, { status: 'accepted', use_amount: 'on' });
        assert.deepEqual(await recorded(), ['contract|-|amount|2400.00|3000.00|Ana']);
    });

    it('the vendor page shows that vendor’s changes to the wedding’s people, never to the vendor', async () => {
        const own = await ana.get(`/vendors/${vendorId}`);
        assert.match(textOf(own.body), /Changes to this vendor’s money.*changed from \$2,400\.00 to \$3,000\.00/);
        const theirs = await flo.get(`/vendors/${vendorId}`);
        assert.equal(theirs.status, 200);
        assert.doesNotMatch(textOf(theirs.body), /\$2,400\.00|Changes to this vendor/);
        const refused = await flo.get('/budget/history');
        assert.notEqual(refused.status, 200);
    });

    it('viewers can read it; another wedding never sees it', async () => {
        assert.match(await history(vik), /\$3,000\.00/);
        assert.doesNotMatch(await history(oli), /Bloom|\$3,000/);
    });

    it('a change that does not save leaves no history', async () => {
        await clear();
        const form = { name: 'X', category: 'Catering', amount: '-5' };
        assert.equal((await ana.post('/budget/expenses', form)).status, 400);
        await vik.post('/budget/limit', { total: '1' });
        await oli.get('/budget');
        assert.equal((await oli.post(`/vendors/${vendorId}/contract`, { contract_total: '1' })).status, 404);
        assert.equal(Number((await one('SELECT count(*) AS n FROM money_changes;')).n), 0);
    });

    it('two edits at once each record the value they replaced', async () => {
        await ana.post('/budget/limit', { total: '100' });
        await clear();
        const { saveBudgetLimit } = await import('../../src/models/budget.js');
        const actor = { userId: (await one(`SELECT id FROM users WHERE email = 'ana@example.com';`)).id, name: 'Ana' };
        await Promise.all([200, 300, 400].map((total) => saveBudgetLimit(weddingId, total, actor)));
        const { rows } = await q(
            'SELECT old_amount::float AS before, new_amount::float AS after FROM money_changes ORDER BY created_at, id;'
        );
        assert.equal(rows.length, 3);
        assert.equal(rows[0].before, 100);
        assert.equal(rows[1].before, rows[0].after);
        assert.equal(rows[2].before, rows[1].after);
    });

    it('deleting the vendor keeps what its contract and payments were', async () => {
        await ana.post(`/vendors/${vendorId}/payments`, { label: '', amount: '700' });
        await clear();
        await ana.post(`/vendors/${vendorId}/delete`);
        assert.deepEqual(await recorded(), ['contract|-|amount|3000.00|-|Ana', 'payment|-|amount|700.00|-|Ana']);
        assert.match(await history(), /Payment Bloom & Co: removed, was \$700\.00/);
    });

    it('older changes are on the next page, in every language', async () => {
        await clear();
        await q(
            `INSERT INTO money_changes (wedding_id, actor_name, subject, old_amount, new_amount, created_at)
             SELECT $1, 'Ana', 'budget_limit', n, n + 1, '2026-01-01T12:00:00Z'::timestamptz + n * INTERVAL '1 second'
             FROM generate_series(1, 101) AS n;`,
            [weddingId]
        );
        const first = await ana.get('/budget/history');
        assert.equal(first.body.match(/class="activity"/g).length, 100);
        const older = first.body.match(/href="(\/budget\/history\?before=[^"]+)"/)[1].replaceAll('&amp;', '&');
        assert.equal((await ana.get(older)).body.match(/class="activity"/g).length, 1);
        assert.equal((await ana.get('/budget/history?before=nonsense')).status, 200);
        for (const [lang, text] of [
            ['es', /cambió de/],
            ['fr', /passé de/],
            ['pt', /mudou de/]
        ]) {
            await ana.post('/language', { language: lang, return_to: '/budget/history' });
            assert.match(await history(), text);
        }
        await ana.post('/language', { language: 'en', return_to: '/' });
    });
});
