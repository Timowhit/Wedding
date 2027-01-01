import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const FILES = ['/budget/categories.csv', '/budget/payments.csv'];

describe('budget and payments as CSV (REQ-117)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let vik;
    let flo;
    let oli;
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const linesOf = async (client, path) =>
        (await client.get(path)).body
            .replace(/^\uFEFF/, '')
            .trimEnd()
            .split('\r\n');

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        oli = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        const vendor = async (name, status, total) =>
            (
                await q(
                    `INSERT INTO vendors (wedding_id, name, category, status, contract_total) VALUES ($1, $2, 'Florist', $3, $4) RETURNING id;`,
                    [weddingId, name, status, total]
                )
            ).rows[0].id;
        const bloom = await vendor('Bloom, "Best" & Co', 'Booked', 1000.1);
        const quote = await vendor('=HYPERLINK("x")', 'Contacted', 500);
        await q(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, label, amount, due_date, paid_on, note) VALUES
                ($1, $2, 'Final', 700.05, '2030-05-01', NULL, NULL),
                ($1, $2, 'Deposit', 300.05, '2030-01-01', '2029-12-30', 'By card'),
                ($1, $3, NULL, 50, NULL, NULL, NULL);`,
            [weddingId, bloom, quote]
        );
        await ana.get('/budget');
        await q(`UPDATE budget_categories SET planned = 900 WHERE wedding_id = $1 AND builtin_key = 'Flowers';`, [
            weddingId
        ]);
        await q(`INSERT INTO budget_items (wedding_id, name, category, amount) VALUES ($1, 'Hall', 'Venue', 200.2);`, [
            weddingId
        ]);
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, bloom]
        );
        for (const client of [vik, flo])
            await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the budget by category has the page’s figures, over-plan as a negative', async () => {
        assert.deepEqual(await linesOf(ana, FILES[0]), [
            'Category,Planned amount,Committed,Left of plan',
            'Flowers,900.00,1000.10,-100.10',
            'Venue,,200.20,'
        ]);
        const page = (await ana.get('/budget')).body;
        for (const path of FILES) assert.ok(page.includes(`href="${path}"`), path);
    });

    it('the payments list every payment by due date, quoted, with formulas made safe', async () => {
        assert.deepEqual(await linesOf(ana, FILES[1]), [
            'Vendor,Category,Status,Payment,Amount ($),Due date,Paid on,Note',
            '"Bloom, ""Best"" & Co",Florist,Booked,Deposit,300.05,2030-01-01,2029-12-30,By card',
            '"Bloom, ""Best"" & Co",Florist,Booked,Final,700.05,2030-05-01,,',
            `"'=HYPERLINK(""x"")",Florist,Contacted,,50.00,,,`
        ]);
    });

    it('downloads as a dated file that no cache keeps', async () => {
        for (const path of FILES) {
            const { headers } = await ana.get(path);
            const header = (name) => (typeof headers.get === 'function' ? headers.get(name) : headers[name]);
            assert.match(header('content-type'), /^text\/csv; charset=utf-8/);
            assert.match(header('content-disposition'), /^attachment; filename\*=UTF-8''[a-z-]+-\d{4}-\d\d-\d\d\.csv$/);
            assert.match(header('cache-control'), /no-store/);
        }
    });

    it('a viewer may download; the vendor, another wedding and signed-out visitors get nothing of it', async () => {
        for (const path of FILES) {
            assert.deepEqual(await linesOf(vik, path), await linesOf(ana, path));
            assert.doesNotMatch((await flo.get(path)).body, /Bloom|1000\.10/);
            const others = await linesOf(oli, path);
            assert.equal(others.length, 1, `${path} has only headings for a wedding without money`);
            assert.equal((await fetch(app.baseUrl + path, { redirect: 'manual' })).status, 302);
        }
    });

    it('headings and suggested names follow the reader’s language', async () => {
        await q(`UPDATE users SET language = 'es' WHERE email = 'vik@example.com';`);
        await vik.post('/language', { language: 'es', return_to: '/budget' });
        const [heading, first] = await linesOf(vik, FILES[0]);
        assert.match(heading, /^Categoría,/);
        assert.match(first, /^Flores,900\.00,/);
    });
});
