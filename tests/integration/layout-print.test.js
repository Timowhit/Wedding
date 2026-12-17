import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('printable floor plan and large venues (REQ-001)', { skip: skipWithoutDb }, () => {
    let app;
    let owner;
    let viewer;
    let outsider;
    let weddingId;
    let mainRoom;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const table = async (name, seats, x, y, roomId) => {
        const { id } = await one(
            `INSERT INTO seating_tables (wedding_id, name, seats) VALUES ($1, $2, $3) RETURNING id;`,
            [weddingId, name, seats]
        );
        if (x !== undefined)
            await q(
                `INSERT INTO layout_items (wedding_id, room_id, kind, table_id, shape, x, y, width, depth)
                 VALUES ($1, $2, 'table', $3, 'round', $4, $5, 6, 6);`,
                [weddingId, roomId, id, x, y]
            );
        return id;
    };

    before(async () => {
        app = await startTestApp();
        owner = await registeredClient(app.baseUrl, 'Lena', 'lena@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vera', 'vera@example.com');
        outsider = await registeredClient(app.baseUrl, 'Otto', 'otto@example.com');
        const rows = (
            await q(
                `SELECT u.email, u.id, wm.wedding_id FROM users u JOIN wedding_members wm ON wm.user_id = u.id AND wm.role = 'owner';`
            )
        ).rows;
        const byEmail = Object.fromEntries(rows.map((row) => [row.email, row]));
        weddingId = byEmail['lena@example.com'].wedding_id;
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'viewer');`, [
            weddingId,
            byEmail['vera@example.com'].id
        ]);
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });

        await owner.get('/layout'); // makes the first room
        mainRoom = (await one(`SELECT id FROM venue_rooms WHERE wedding_id = $1;`, [weddingId])).id;
        const terrace = (
            await one(
                `INSERT INTO venue_rooms (wedding_id, name, width, depth, unit) VALUES ($1, 'Terrace', 12, 8, 'm') RETURNING id;`,
                [weddingId]
            )
        ).id;
        await table('Table 10', 8, 10, 10, mainRoom);
        await table('Table 2', 10, 30, 10, mainRoom);
        await table('Head table', 6); // not placed anywhere
        await q(
            `INSERT INTO layout_items (wedding_id, room_id, kind, label, shape, x, y, width, depth)
             VALUES ($1, $2, 'bar', 'Cocktail bar', 'rect', 5, 5, 3, 1), ($1, NULL, 'cake', NULL, 'round', 0, 0, 2, 2);`,
            [weddingId, terrace]
        );
        // Another wedding's room, which must never appear.
        await outsider.get('/layout');
        const otherWedding = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'otto@example.com';`
            )
        ).wedding_id;
        await q(`UPDATE venue_rooms SET name = 'Otto secret hall' WHERE wedding_id = $1;`, [otherWedding]);
    });
    after(() => app?.close());

    it('the layout links to the printable plan, in black and white or colour', async () => {
        const page = (await owner.get('/layout')).body;
        assert.match(page, /href="\/layout\?print=1">Printable floor plan</);
        assert.match(page, /href="\/layout\?print=1&amp;color=1"/);
    });

    it('prints every room on its own landscape page with a key naming each piece, tables in number order', async () => {
        const page = await owner.get('/layout?print=1');
        assert.equal(page.status, 200);
        assert.match(
            page.body,
            /<body class="print-view print-view--landscape print-mono"/,
            'black and white by default'
        );
        assert.doesNotMatch(page.body, /class="site-header/, 'no menu on the sheet');
        assert.equal((page.body.match(/<section class="plan-sheet"/g) ?? []).length, 2, 'one sheet per room');
        assert.equal((page.body.match(/<svg class="floor-plan"[^>]*role="img"/g) ?? []).length, 2, 'not editable');
        assert.doesNotMatch(page.body, /data-layout-editable|<form/);
        const ids = [...page.body.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
        assert.equal(new Set(ids).size, ids.length, 'every plan has its own title and grid ids');

        const text = textOf(page.body);
        assert.match(text, /Main room · 60 × 40 ft/);
        assert.match(text, /Terrace · 12 × 8 m/);
        assert.ok(text.indexOf('Table 2 6 × 6 0/10') < text.indexOf('Table 10 6 × 6 0/8'), 'Table 2 before Table 10');
        assert.match(text, /Cocktail bar \(Bar\) 3 × 1/, 'a labelled piece also says what it is');
        assert.match(text, /Not on any plan yet: Head table, Cake/);
        assert.doesNotMatch(text, /Otto secret hall/);
    });

    it('in colour on request, and a room with nothing in it says so', async () => {
        await q(`DELETE FROM layout_items WHERE wedding_id = $1 AND kind = 'bar';`, [weddingId]);
        const page = (await owner.get('/layout?print=1&color=1')).body;
        assert.match(page, /<body class="print-view print-view--landscape"/);
        assert.match(textOf(page), /Terrace · 12 × 8 m .*Nothing is placed in this room yet/);
    });

    it('viewers can print it; people outside the wedding see only their own rooms', async () => {
        const page = await viewer.get('/layout?print=1');
        assert.equal(page.status, 200);
        assert.match(textOf(page.body), /Table 10/);
        const other = textOf((await outsider.get('/layout?print=1')).body);
        assert.match(other, /Otto secret hall/);
        assert.doesNotMatch(other, /Table 10|Terrace/);
    });

    it('a large venue keeps readable labels: its plan scrolls sideways in its card instead of shrinking', async () => {
        assert.doesNotMatch((await owner.get('/layout')).body, /floor-plan-scroll/, 'a 60 × 40 ft room fits as before');
        await q(`UPDATE venue_rooms SET width = 200, depth = 120 WHERE id = $1;`, [mainRoom]);
        const page = (await owner.get('/layout')).body;
        assert.match(
            page,
            /<div class="floor-plan-scroll floor-plan-scroll--min-80" role="region" tabindex="0" aria-labelledby="plan-heading"><svg class="floor-plan"|<div class="floor-plan-scroll floor-plan-scroll--min-80" role="region" tabindex="0" aria-labelledby="plan-heading">\s*<svg class="floor-plan"/
        );
        assert.match(page, /data-layout-editable/, 'still editable');
        await q(`UPDATE venue_rooms SET width = 60, depth = 40 WHERE id = $1;`, [mainRoom]);
    });

    it('in every language', async () => {
        const words = { es: 'Plano para imprimir', fr: 'Plan à imprimer', pt: 'Planta para imprimir' };
        const keys = {
            es: 'Todavía fuera de los planos',
            fr: 'Sur aucun plan pour l’instant',
            pt: 'Ainda fora das plantas'
        };
        try {
            for (const lang of Object.keys(words)) {
                await q(`UPDATE users SET language = $1 WHERE email = 'lena@example.com';`, [lang]);
                assert.match((await owner.get('/layout')).body, new RegExp(words[lang]), lang);
                assert.match(textOf((await owner.get('/layout?print=1')).body), new RegExp(keys[lang]), lang);
            }
        } finally {
            await q(`UPDATE users SET language = 'en' WHERE email = 'lena@example.com';`);
        }
    });
});
