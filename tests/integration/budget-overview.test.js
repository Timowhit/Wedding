import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';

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

describe('budget money overview (CLD-070)', { skip: skipWithoutDb }, () => {
    let app;
    let m;
    let bea;
    let vik;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const vendor = async (wedding, name, status) =>
        (
            await q(
                `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, $2, 'Florist', $3) RETURNING id;`,
                [wedding, name, status]
            )
        ).rows[0].id;
    const pay = (wedding, vendorId, amount, due, paid = null) =>
        q(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, amount, due_date, paid_on) VALUES ($1, $2, $3, $4, $5);`,
            [wedding, vendorId, amount, due, paid]
        );

    before(async () => {
        app = await startTestApp();
        m = await import('../../src/models/payments.js');
        bea = await registeredClient(app.baseUrl, 'Bea', 'bea@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'bea@example.com';`
            )
        ).rows[0].wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await vik.post('/wedding/switch', { wedding_id: weddingId, return_to: '/budget' });
    });
    after(() => app?.close());

    it('an empty wedding shows zeros and asks for a total budget', async () => {
        assert.deepEqual(await m.findBudgetOverview(weddingId), {
            overdue: 0,
            overdueCount: 0,
            dueSoon: 0,
            dueSoonCount: 0,
            allocated: 0,
            unallocated: null
        });
        const page = textOf((await bea.get('/budget')).body);
        assert.match(page, /Overdue \$0\.00 0 vendor payments past due/);
        assert.match(page, /Due in the next 30 days \$0\.00 0 vendor payments/);
        assert.match(page, /Planned in categories \$0\.00 Set a total budget to compare/);
        assert.match(page, /Left in budget — Total budget minus committed/);
    });

    it('overdue is before today; due soon runs from today to today plus 30, only for booked vendors', async () => {
        const today = todayIso();
        const booked = await vendor(weddingId, 'Bloom', 'Booked');
        await pay(weddingId, booked, 100.1, plusDays(today, -1)); // overdue
        await pay(weddingId, booked, 200.2, plusDays(today, -40)); // overdue
        await pay(weddingId, booked, 300, today); // due today: due soon, not overdue
        await pay(weddingId, booked, 400, plusDays(today, 30)); // last day of the window
        await pay(weddingId, booked, 500, plusDays(today, 31)); // outside the window
        await pay(weddingId, booked, 600, plusDays(today, -5), plusDays(today, -6)); // paid
        await pay(weddingId, booked, 700, null); // no due date
        const declined = await vendor(weddingId, 'Gone', 'Declined');
        await pay(weddingId, declined, 800, plusDays(today, -3)); // a declined vendor's unpaid payment is not owed
        const researching = await vendor(weddingId, 'Maybe', 'Researching');
        await pay(weddingId, researching, 900, plusDays(today, 2));

        const other = (await q(`INSERT INTO weddings (name) VALUES ('Elsewhere') RETURNING id;`)).rows[0].id;
        const theirs = await vendor(other, 'Theirs', 'Booked');
        await pay(other, theirs, 5000, plusDays(today, -2));

        const overview = await m.findBudgetOverview(weddingId);
        assert.equal(overview.overdue, 300.3, 'cents add up exactly');
        assert.equal(overview.overdueCount, 2);
        assert.equal(overview.dueSoon, 700);
        assert.equal(overview.dueSoonCount, 2);

        // The totals agree with the "Payments due" list for the same window.
        const listed = await m.findPaymentsDue(weddingId, { today });
        assert.equal(
            listed.reduce((sum, row) => sum + Math.round(row.amount * 100), 0),
            Math.round((overview.overdue + overview.dueSoon) * 100)
        );

        const page = textOf((await bea.get('/budget')).body);
        assert.match(page, /Overdue \$300\.30 2 vendor payments past due/);
        assert.match(page, /Due in the next 30 days \$700\.00 2 vendor payments/);
    });

    it('a single payment reads in the singular', async () => {
        const w = (await q(`INSERT INTO weddings (name) VALUES ('Single') RETURNING id;`)).rows[0].id;
        const v = await vendor(w, 'One', 'Booked');
        await pay(w, v, 50, plusDays(todayIso(), -1));
        assert.equal((await m.findBudgetOverview(w)).overdueCount, 1);
        const bea2 = await registeredClient(app.baseUrl, 'Uno', 'uno@example.com');
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = 'uno@example.com';`,
            [w]
        );
        await bea2.post('/wedding/switch', { wedding_id: w, return_to: '/budget' });
        assert.match(textOf((await bea2.get('/budget')).body), /1 vendor payment past due/);
    });

    it('planned in categories against the total budget: unplanned, then over-planned', async () => {
        await bea.get('/budget'); // creates the suggested categories
        await q(`INSERT INTO budget_limits (wedding_id, total) VALUES ($1, 10000);`, [weddingId]);
        await q(`UPDATE budget_categories SET planned = 4000.5 WHERE wedding_id = $1 AND builtin_key = 'Venue';`, [
            weddingId
        ]);
        await q(`UPDATE budget_categories SET planned = 1999.5 WHERE wedding_id = $1 AND builtin_key = 'Catering';`, [
            weddingId
        ]);
        let overview = await m.findBudgetOverview(weddingId);
        assert.equal(overview.allocated, 6000);
        assert.equal(overview.unallocated, 4000);
        assert.match(
            textOf((await bea.get('/budget')).body),
            /Planned in categories \$6,000\.00 \$4,000\.00 of the budget not planned yet/
        );

        await q(`UPDATE budget_categories SET planned = 9000 WHERE wedding_id = $1 AND builtin_key = 'Catering';`, [
            weddingId
        ]);
        overview = await m.findBudgetOverview(weddingId);
        assert.equal(overview.unallocated, -3000.5);
        const html = (await bea.get('/budget')).body;
        assert.match(textOf(html), /\$3,000\.50 more planned than the budget/);
    });

    it('a viewer sees the same figures but no forms; the print button needs JavaScript', async () => {
        const html = (await vik.get('/budget')).body;
        const page = textOf(html);
        assert.match(page, /Overdue \$300\.30/);
        assert.doesNotMatch(html, /action="\/budget\/limit"/);
        assert.match(
            html,
            /<button type="button" class="btn btn-secondary btn-small" data-print hidden>Print this summary<\/button>/
        );
    });

    it('labels and hints in every language, with "left in budget" never worded like "still owed"', async () => {
        const words = {
            es: ['Vencido', 'Disponible', 'Pendiente'],
            fr: ['En retard', 'Disponible', 'Reste dû'],
            pt: ['Atrasado', 'Disponível', 'A pagar']
        };
        for (const [lang, [overdue, remaining, owed]] of Object.entries(words)) {
            await bea.post('/language', { language: lang, return_to: '/budget' });
            const page = textOf((await bea.get('/budget')).body);
            assert.match(page, new RegExp(overdue), lang);
            assert.match(page, new RegExp(remaining), lang);
            assert.match(page, new RegExp(owed), lang);
            assert.doesNotMatch(page, /budget\.[a-zA-Z]+/, `${lang}: no missing key`);
        }
        await bea.post('/language', { language: 'en', return_to: '/budget' });
    });
});
