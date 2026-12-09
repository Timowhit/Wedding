import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('editing a budget expense (REQ-097)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let outsider;
    let weddingId;
    let expenseId;
    const q = (sql, params) => app.pool.query(sql, params);
    const expense = async () =>
        (await q(`SELECT name, category, amount::text AS amount FROM budget_items WHERE id = $1;`, [expenseId]))
            .rows[0];

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        await ana.get('/budget');
        await ana.post('/budget/limit', { total: '10000' });
        await ana.post('/budget/expenses', { name: 'Venu deposit', category: 'Photography', amount: '30' });
        expenseId = (await q(`SELECT id FROM budget_items WHERE wedding_id = $1;`, [weddingId])).rows[0].id;
    });
    after(() => app?.close());

    it('each expense has an Edit link for editors, not for viewers', async () => {
        assert.match(
            (await ana.get('/budget')).body,
            new RegExp(`href="/budget/expenses/${expenseId}/edit" aria-label="Edit Venu deposit"`)
        );
        assert.doesNotMatch((await viewer.get('/budget')).body, /\/budget\/expenses\/[^/]+\/edit/);
    });

    it('the edit page shows the saved values in a plain form', async () => {
        const page = await ana.get(`/budget/expenses/${expenseId}/edit`);
        assert.equal(page.status, 200);
        assert.match(page.body, new RegExp(`<form method="post" action="/budget/expenses/${expenseId}/edit"`));
        assert.match(page.body, /name="_csrf"/);
        assert.match(page.body, /id="name" name="name"[^>]*value="Venu deposit"/);
        assert.match(page.body, /<option value="Photography" selected>/);
        assert.match(page.body, /id="amount" name="amount"[^>]*value="30.00"/);
    });

    it('saving corrects the expense, updates the totals and logs the change', async () => {
        const saved = await ana.post(`/budget/expenses/${expenseId}/edit`, {
            name: 'Venue deposit',
            category: 'Venue',
            amount: '3,000.50'
        });
        assert.equal(saved.status, 302);
        assert.equal(saved.location, '/budget');
        assert.deepEqual(await expense(), { name: 'Venue deposit', category: 'Venue', amount: '3000.50' });
        const page = (await ana.get('/budget')).body;
        assert.match(page, /“Venue deposit” saved\./);
        assert.match(page, /\$3,000\.50/);
        assert.match(page, /\$6,999\.50/, 'left in budget follows the new amount');
        const logged = await q(`SELECT key FROM activity_log WHERE wedding_id = $1 ORDER BY created_at DESC LIMIT 1;`, [
            weddingId
        ]);
        assert.equal(logged.rows[0]?.key, 'budget.expenseSaved');
    });

    it('a wrong value is shown with its error, keeping what was typed and changing nothing', async () => {
        const before = await expense();
        for (const form of [
            { name: 'Ünïcode ✓ deposit', category: 'Venue', amount: '-5' },
            { name: 'Ünïcode ✓ deposit', category: 'Venue', amount: '' },
            { name: '', category: 'Venue', amount: '12' },
            { name: 'Ünïcode ✓ deposit', category: 'Not a category', amount: '12' }
        ]) {
            const page = await ana.post(`/budget/expenses/${expenseId}/edit`, form);
            assert.equal(page.status, 400, JSON.stringify(form));
            assert.match(page.body, /aria-invalid="true"/);
            if (form.name) assert.match(page.body, /value="Ünïcode ✓ deposit"/);
        }
        assert.deepEqual(await expense(), before);
    });

    it('viewers, other weddings, unknown or malformed ids and missing CSRF change nothing', async () => {
        const before = await expense();
        const form = { name: 'Hacked', category: 'Venue', amount: '1' };
        // A viewer is turned away by the editor guard (a redirect with a notice); nothing is saved.
        await viewer.post(`/budget/expenses/${expenseId}/edit`, form);
        assert.notEqual((await viewer.get(`/budget/expenses/${expenseId}/edit`)).status, 200);
        await outsider.get('/budget');
        assert.equal((await outsider.get(`/budget/expenses/${expenseId}/edit`)).status, 404);
        assert.equal((await outsider.post(`/budget/expenses/${expenseId}/edit`, form)).status, 404);
        assert.equal((await ana.get('/budget/expenses/00000000-0000-4000-8000-000000000000/edit')).status, 404);
        assert.equal((await ana.post('/budget/expenses/not-a-uuid/edit', form)).status, 404);
        assert.equal((await ana.post(`/budget/expenses/${expenseId}/edit`, { ...form, _csrf: null })).status, 403);
        assert.deepEqual(await expense(), before);
    });
});
