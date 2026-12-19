import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('deleting or leaving a wedding', { skip: skipWithoutDb }, () => {
    let app;
    let owner;
    let editor;
    const q = (sql, params) => app.pool.query(sql, params);
    const weddingOf = async (email) =>
        (
            await q(
                `SELECT w.id, w.name FROM weddings w JOIN wedding_members m ON m.wedding_id = w.id
                 JOIN users u ON u.id = m.user_id WHERE u.email = $1 AND m.role = 'owner';`,
                [email]
            )
        ).rows[0];
    const exists = async (id) => (await q('SELECT 1 FROM weddings WHERE id = $1;', [id])).rowCount === 1;

    before(async () => {
        app = await startTestApp();
        owner = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        await owner.post('/settings/wedding', { name: 'Ana & Luis', wedding_date: '' });
        editor = await registeredClient(app.baseUrl, 'Eli', 'eli@example.com');
        const wedding = await weddingOf('ana@example.com');
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role)
             SELECT $1, id, 'editor' FROM users WHERE email = 'eli@example.com';`,
            [wedding.id]
        );
        await editor.post('/wedding/switch', { wedding_id: wedding.id, return_to: '/' });
    });
    after(() => app?.close());

    it('the owner is offered deletion behind typing the name; other members are offered leaving instead', async () => {
        const page = (await owner.get('/settings')).body;
        assert.match(page, /<form method="post" action="\/settings\/wedding\/delete"/);
        assert.match(page, /<label[^>]* for="delete-confirm-name"/);
        assert.match(page, /id="delete-confirm-name" name="confirm_name"/);
        assert.doesNotMatch(page, /action="\/settings\/leave"/);

        const theirs = (await editor.get('/settings')).body;
        assert.doesNotMatch(theirs, /action="\/settings\/wedding\/delete"/);
        assert.match(theirs, /action="\/settings\/leave"/);
    });

    it('a member who is not the owner cannot delete it', async () => {
        const { id } = await weddingOf('ana@example.com');
        await editor.post('/settings/wedding/delete', { confirm_name: 'Ana & Luis' });
        assert.ok(await exists(id));
    });

    it('a name that does not match shows the form again with an error, and deletes nothing', async () => {
        const { id } = await weddingOf('ana@example.com');
        const response = await owner.post('/settings/wedding/delete', { confirm_name: 'Ana and Luis' });
        assert.equal(response.status, 400);
        assert.match(response.body, /id="delete-confirm-name" name="confirm_name"[^>]*aria-invalid="true"/);
        assert.match(response.body, /value="Ana and Luis"/);
        assert.ok(await exists(id));
    });

    it('a wedding with invoices is kept: invoice records are never deleted', async () => {
        const { id } = await weddingOf('ana@example.com');
        const invoice = await q(
            `INSERT INTO invoices (wedding_id, number, title, issued_on) VALUES ($1, 1, 'Deposit', '2026-12-01') RETURNING id;`,
            [id]
        );
        const response = await owner.post('/settings/wedding/delete', { confirm_name: 'Ana & Luis' });
        assert.equal(response.status, 302);
        assert.equal(response.location, '/settings#card-delete');
        assert.ok(await exists(id));
        assert.match((await owner.get('/settings')).body, /invoices/i);
        await q('DELETE FROM invoices WHERE id = $1;', [invoice.rows[0].id]);
    });

    it("a wedding with someone's logged hours is kept: that time can still be billed", async () => {
        const { id } = await weddingOf('ana@example.com');
        const entry = await q(
            `INSERT INTO time_entries (user_id, wedding_id, worked_on, minutes, note)
             SELECT id, $1, '2026-12-01', 90, 'Venue visit' FROM users WHERE email = 'eli@example.com' RETURNING id;`,
            [id]
        );
        const response = await owner.post('/settings/wedding/delete', { confirm_name: 'Ana & Luis' });
        assert.equal(response.location, '/settings#card-delete');
        assert.ok(await exists(id));
        assert.match((await owner.get('/settings')).body, /logged time/i);
        await q('DELETE FROM time_entries WHERE id = $1;', [entry.rows[0].id]);
    });

    it('typing the name deletes the wedding for everyone, and its members carry on without it', async () => {
        const { id } = await weddingOf('ana@example.com');
        const response = await owner.post('/settings/wedding/delete', { confirm_name: '  ana & luis ' });
        assert.equal(response.status, 302);
        assert.equal(response.location, '/');
        assert.equal(await exists(id), false);
        assert.match((await owner.get('/welcome')).body, /deleted/i);

        // The other member was looking at it: they carry on in their own wedding.
        const next = await editor.get('/checklist');
        assert.equal(next.status, 200);
        assert.doesNotMatch(next.body, /Ana &amp; Luis/);
    });
});
