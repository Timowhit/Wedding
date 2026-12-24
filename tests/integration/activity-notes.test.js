import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('activity log: ticked tasks, applied templates and dragged pieces (CLD-011)', { skip: skipWithoutDb }, () => {
    let app;
    let ana; // owner, a planner
    let vik; // viewer
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const entries = async () =>
        (
            await q(`SELECT key, vars FROM activity_log WHERE wedding_id = $1 ORDER BY created_at, id;`, [weddingId])
        ).rows.map((row) => [row.key, row.vars.name ?? null]);
    const clearLog = () => q('DELETE FROM activity_log WHERE wedding_id = $1;', [weddingId]);
    const jsonPost = (client, path, fields) =>
        client.request(path, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
            body: new URLSearchParams({ _csrf: client.csrfToken, ...fields })
        });

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        await q(`UPDATE users SET account_type = 'planner' WHERE email = 'ana@example.com';`);
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await vik.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('ticking a task off and back on is logged with its name', async () => {
        const task = await one(
            `INSERT INTO checklist_tasks (wedding_id, text, category) VALUES ($1, 'Book the band', 'Music') RETURNING id;`,
            [weddingId]
        );
        await clearLog();
        assert.equal((await ana.post(`/checklist/${task.id}/toggle`, {})).status, 302);
        assert.equal((await ana.post(`/checklist/${task.id}/toggle`, {})).status, 302);
        assert.deepEqual(await entries(), [
            ['checklist.ticked', 'Book the band'],
            ['checklist.unticked', 'Book the band']
        ]);
        const text = textOf((await ana.get('/activity')).body);
        assert.match(text, /Checklist Task “Book the band” done\. Ana/);
        assert.match(text, /Checklist Task “Book the band” marked not done\. Ana/);
    });

    it('a tick that is refused, or by a viewer, is not logged', async () => {
        const first = await one(
            `INSERT INTO checklist_tasks (wedding_id, text, category) VALUES ($1, 'Choose the venue', 'Venue') RETURNING id;`,
            [weddingId]
        );
        const waiting = await one(
            `INSERT INTO checklist_tasks (wedding_id, text, category) VALUES ($1, 'Send invitations', 'Invitations') RETURNING id;`,
            [weddingId]
        );
        await q('INSERT INTO checklist_task_dependencies (task_id, depends_on_id, wedding_id) VALUES ($1, $2, $3);', [
            waiting.id,
            first.id,
            weddingId
        ]);
        await clearLog();
        await ana.post(`/checklist/${waiting.id}/toggle`, {}); // still waiting on the venue
        await vik.post(`/checklist/${first.id}/toggle`, {});
        assert.deepEqual(await entries(), []);
    });

    it('applying a whole-wedding template is logged in the wedding, by name', async () => {
        await ana.post('/templates/wedding', { name: 'Garden wedding' });
        const template = await one(`SELECT id FROM templates WHERE name = 'Garden wedding';`);
        await clearLog();
        assert.equal((await ana.post(`/templates/${template.id}/apply`, {})).location, '/');
        assert.deepEqual(await entries(), [['dashboard.templateApplied', 'Garden wedding']]);
        assert.match(textOf((await ana.get('/activity')).body), /Template “Garden wedding” added to the wedding\. Ana/);
    });

    it('dragging a piece around is one entry; another piece, or a refused move, is not merged', async () => {
        await ana.get('/layout');
        await ana.post('/layout/items', { kind: 'dance_floor', label: 'Dance floor' });
        await ana.post('/layout/items', { kind: 'dance_floor', label: '' });
        const [floor, plain] = (
            await q(
                `SELECT id FROM layout_items WHERE wedding_id = $1 AND kind = 'dance_floor' ORDER BY created_at, id;`,
                [weddingId]
            )
        ).rows;
        await clearLog();
        for (const x of ['10', '12', '14'])
            assert.equal((await jsonPost(ana, `/layout/items/${floor.id}/move`, { x, y: '10' })).status, 200);
        assert.equal((await jsonPost(ana, `/layout/items/${plain.id}/move`, { x: '30', y: '30' })).status, 200);
        assert.equal((await jsonPost(ana, `/layout/items/${floor.id}/move`, { x: 'left', y: '' })).status, 400);
        assert.deepEqual(await entries(), [
            ['layout.moved', 'Dance floor'],
            ['layout.movedPiece', null]
        ]);
        // Back to the first piece: no longer the latest entry, so it is logged again.
        await jsonPost(ana, `/layout/items/${floor.id}/move`, { x: '20', y: '10' });
        assert.equal((await entries()).length, 3);
        const text = textOf((await ana.get('/activity')).body);
        assert.match(text, /Dance floor moved on the plan\. Ana/);
        assert.match(text, /A piece was moved on the plan\. Ana/);
    });
});
