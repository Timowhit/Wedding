import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&#39;|&rsquo;/g, "'")
        .replace(/\s+/g, ' ');

/** The "Next tasks" card of the wedding dashboard, or '' when it is not shown. */
const nextTasksCard = (html) =>
    html.match(/<section[^>]*aria-labelledby="next-tasks-heading"[\s\S]*?<\/section>/)?.[0] ?? '';

describe('deleting a task from the wedding dashboard', { skip: skipWithoutDb }, () => {
    let app;
    let ana; // owner
    let eve; // editor
    let vik; // viewer
    let flo; // vendor
    let oli; // owner of another wedding
    let weddingId;
    let otherWeddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const addTask = async (text, { due = null, done = false, wedding = weddingId } = {}) =>
        (
            await q(
                `INSERT INTO checklist_tasks (wedding_id, text, category, due_date, done) VALUES ($1, $2, 'Planning', $3, $4) RETURNING id;`,
                [wedding, text, due, done]
            )
        ).rows[0].id;
    const taskExists = async (id) => (await q(`SELECT 1 FROM checklist_tasks WHERE id = $1;`, [id])).rowCount === 1;
    const weddingOf = async (email) =>
        (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                 WHERE u.email = $1 AND wm.role = 'owner';`,
                [email]
            )
        ).rows[0].wedding_id;

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        eve = await registeredClient(app.baseUrl, 'Eve', 'eve@example.com');
        vik = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        oli = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = await weddingOf('ana@example.com');
        otherWeddingId = await weddingOf('oli@example.com');
        const vendorId = (
            await q(
                `INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'Flo Flowers', 'Florist') RETURNING id;`,
                [weddingId]
            )
        ).rows[0].id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id)
             SELECT $1, u.id, m.role, CASE WHEN m.role = 'vendor' THEN $2::uuid END
             FROM users u JOIN (VALUES ('eve@example.com', 'editor'), ('vik@example.com', 'viewer'), ('flo@example.com', 'vendor')) AS m(email, role)
               ON m.email = u.email;`,
            [weddingId, vendorId]
        );
        for (const client of [eve, vik, flo])
            await client.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    beforeEach(() => q(`DELETE FROM checklist_tasks;`));
    after(() => app?.close());

    it('lists the next open tasks, soonest due first, with an Edit link and a Delete form that needs no script', async () => {
        const today = todayIso();
        const year = Number(today.slice(0, 4));
        await addTask('Book the band', { due: `${year + 1}-05-01` });
        await addTask('Order the cake', { due: `${year + 1}-02-01` });
        await addTask('Taste the menu');
        await addTask('Send the invitations', { done: true });
        const cakeId = (await q(`SELECT id FROM checklist_tasks WHERE text = 'Order the cake';`)).rows[0].id;

        const card = nextTasksCard((await ana.get('/')).body);
        assert.match(textOf(card), /Next tasks Order the cake .* Book the band .* Taste the menu/);
        assert.doesNotMatch(card, /Send the invitations/, 'done tasks are not listed');
        assert.match(card, new RegExp(`href="/checklist/${cakeId}/edit"`));
        const form = card.match(
            new RegExp(`<form method="post" action="/checklist/${cakeId}/delete"[^>]*>[\\s\\S]*?</form>`)
        )?.[0];
        assert.ok(form, 'each task has a plain POST delete form');
        assert.match(form, /<p>Delete the task “Order the cake”\?<\/p>/, 'the same confirmation as the checklist');
        assert.match(form, /name="_csrf"/);
        assert.match(form, /name="return_to" value="\/"/);
        assert.match(form, /aria-label="Delete Order the cake"/);
        assert.match(
            card,
            new RegExp(
                `<details class="row-actions__delete">\\s*<summary class="link-action link-action--danger"[^>]*>Delete</summary>\\s*<form method="post" action="/checklist/${cakeId}/delete"`
            ),
            'Delete only opens the confirmation, so deleting needs a second tap even without JavaScript (QA-013)'
        );
        assert.doesNotMatch(form, /data-confirm/, 'no second, browser-dialog confirmation on top');
    });

    it('shows at most five tasks and no card when nothing is open', async () => {
        assert.equal(nextTasksCard((await ana.get('/')).body), '', 'no card without open tasks');
        for (let i = 1; i <= 7; i += 1) await addTask(`Task ${i}`);
        const card = nextTasksCard((await ana.get('/')).body);
        assert.equal((card.match(/action="\/checklist\/[^"]+\/delete"/g) ?? []).length, 5);
    });

    it('the owner and an editor delete a task and come back to the dashboard', async () => {
        for (const [client, text] of [
            [ana, 'Hire a photographer'],
            [eve, 'Pick the flowers']
        ]) {
            const id = await addTask(text);
            await client.get('/');
            const response = await client.post(`/checklist/${id}/delete`, { return_to: '/' });
            assert.equal(response.status, 302);
            assert.equal(response.location, '/');
            assert.equal(await taskExists(id), false);
            const page = await client.get('/');
            assert.match(textOf(page.body), /Task removed\./);
            assert.doesNotMatch(nextTasksCard(page.body), new RegExp(text));
        }
    });

    it('deleting from the checklist still returns to the checklist, and a tampered return address is ignored', async () => {
        const fromList = await addTask('From the list');
        assert.equal(
            (await ana.post(`/checklist/${fromList}/delete`, { return_to: '/checklist?status=open' })).location,
            '/checklist?status=open'
        );
        for (const returnTo of ['https://evil.example/', '//evil.example/', '/guests', '/?next=x']) {
            const id = await addTask(`Tampered ${returnTo}`);
            const response = await ana.post(`/checklist/${id}/delete`, { return_to: returnTo });
            assert.equal(response.location, '/checklist', returnTo);
            assert.equal(await taskExists(id), false);
        }
    });

    it('a viewer sees the tasks without Edit or Delete, and cannot delete one', async () => {
        const id = await addTask('Choose the readings');
        const card = nextTasksCard((await vik.get('/')).body);
        assert.match(card, /Choose the readings/);
        assert.doesNotMatch(card, /\/delete"|\/edit"/);
        const response = await vik.post(`/checklist/${id}/delete`, { return_to: '/' });
        assert.equal(response.status, 302);
        assert.notEqual(response.location, '/', 'refused, not sent back as if it worked');
        assert.equal(await taskExists(id), true);
    });

    it('a vendor sees no tasks on their home page and cannot delete one', async () => {
        const id = await addTask('Confirm the seating plan');
        assert.doesNotMatch((await flo.get('/')).body, /Confirm the seating plan|next-tasks-heading/);
        assert.equal((await flo.post(`/checklist/${id}/delete`, { return_to: '/' })).status, 404);
        assert.equal(await taskExists(id), true);
    });

    it("another wedding's task id is not found and the task stays", async () => {
        const mine = await addTask('Ana task');
        const theirs = await addTask('Oli task', { wedding: otherWeddingId });
        await oli.get('/');
        assert.equal((await oli.post(`/checklist/${mine}/delete`, { return_to: '/' })).status, 404);
        assert.equal((await ana.post(`/checklist/${theirs}/delete`, { return_to: '/' })).status, 404);
        assert.equal(await taskExists(mine), true);
        assert.equal(await taskExists(theirs), true);
        assert.doesNotMatch(nextTasksCard((await ana.get('/')).body), /Oli task/);
    });

    it('a malformed id is not found; signed out or without a CSRF token nothing is deleted', async () => {
        assert.equal((await ana.post('/checklist/not-a-uuid/delete', { return_to: '/' })).status, 404);
        const id = await addTask('Keep me');
        assert.equal((await ana.post(`/checklist/${id}/delete`, { return_to: '/', _csrf: null })).status, 403);
        const stranger = new TestClient(app.baseUrl);
        const signedOut = await stranger.post(`/checklist/${id}/delete`, { return_to: '/' });
        assert.ok([302, 403].includes(signedOut.status));
        assert.equal(await taskExists(id), true);
    });

    it('a task deleted twice (stale page) is not found the second time', async () => {
        const id = await addTask('Twice');
        assert.equal((await ana.post(`/checklist/${id}/delete`, { return_to: '/' })).status, 302);
        assert.equal((await ana.post(`/checklist/${id}/delete`, { return_to: '/' })).status, 404);
    });
});
