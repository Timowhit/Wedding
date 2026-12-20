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
            `INSERT INTO invoices (wedding_id, number, title, issued_on, due_on) VALUES ($1, 1, 'Deposit', '2026-12-01', '2026-12-31') RETURNING id;`,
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
    it('a fully populated wedding deletes cleanly, taking every one of its records with it', async () => {
        const zoe = await registeredClient(app.baseUrl, 'Zoe', 'zoe@example.com');
        await zoe.post('/settings/wedding', { name: 'Zoe & Max', wedding_date: '' });
        const { id } = await weddingOf('zoe@example.com');
        const one = async (sql, params = []) => (await q(sql, [id, ...params])).rows[0];
        const vendor = await one(`INSERT INTO vendors (wedding_id, name) VALUES ($1, 'Florist') RETURNING id;`);
        const table = await one(
            `INSERT INTO seating_tables (wedding_id, name, seats) VALUES ($1, 'Table 1', 8) RETURNING id;`
        );
        const hotel = await one(
            `INSERT INTO hotel_blocks (wedding_id, name, rooms) VALUES ($1, 'Inn', 10) RETURNING id;`
        );
        const guest = await one(
            `INSERT INTO guests (wedding_id, name, table_id, hotel_block_id) VALUES ($1, 'Rosa', $2, $3) RETURNING id;`,
            [table.id, hotel.id]
        );
        const first = await one(
            `INSERT INTO checklist_tasks (wedding_id, text) VALUES ($1, 'Book venue') RETURNING id;`
        );
        const second = await one(
            `INSERT INTO checklist_tasks (wedding_id, text) VALUES ($1, 'Send invites') RETURNING id;`
        );
        await one(
            `INSERT INTO checklist_task_dependencies (wedding_id, task_id, depends_on_id) VALUES ($1, $2, $3) RETURNING task_id;`,
            [second.id, first.id]
        );
        await one(`INSERT INTO vendor_payments (wedding_id, vendor_id, amount) VALUES ($1, $2, 50000) RETURNING id;`, [
            vendor.id
        ]);
        await one(`INSERT INTO budget_items (wedding_id, name, amount) VALUES ($1, 'Flowers', 80000) RETURNING id;`);
        await one(
            `INSERT INTO schedule_items (wedding_id, starts_at, title, vendor_id) VALUES ($1, '15:00', 'Ceremony', $2) RETURNING id;`,
            [vendor.id]
        );
        await one(
            `INSERT INTO appointments (wedding_id, title, starts_on, vendor_id) VALUES ($1, 'Tasting', '2027-03-01', $2) RETURNING id;`,
            [vendor.id]
        );
        await one(`INSERT INTO gifts (wedding_id, guest_id, description) VALUES ($1, $2, 'Vase') RETURNING id;`, [
            guest.id
        ]);
        await one(`INSERT INTO decisions (wedding_id, title) VALUES ($1, 'Menu') RETURNING id;`);
        await one(`INSERT INTO wedding_colors (wedding_id, hex) VALUES ($1, '#aabbcc') RETURNING id;`);
        await one(
            `INSERT INTO emergency_info (wedding_id, notes) VALUES ($1, 'Nearest hospital') RETURNING wedding_id;`
        );
        await one(
            `INSERT INTO activity_log (wedding_id, actor_name, key) VALUES ($1, 'Zoe', 'activity.guestAdded') RETURNING id;`
        );

        const response = await zoe.post('/settings/wedding/delete', { confirm_name: 'Zoe & Max' });
        assert.equal(response.status, 302);
        assert.equal(response.location, '/');
        assert.equal(await exists(id), false);
        // Every table that points at weddings is left with nothing of this one.
        const { rows: tables } = await q(
            `SELECT DISTINCT tc.table_name, kcu.column_name
               FROM information_schema.table_constraints tc
               JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name
               JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name
              WHERE tc.constraint_type = 'FOREIGN KEY' AND ccu.table_name = 'weddings' AND tc.table_schema = 'public';`
        );
        for (const { table_name: name, column_name: column } of tables) {
            const left = await q(`SELECT count(*)::int AS n FROM "${name}" WHERE "${column}" = $1;`, [id]);
            assert.equal(left.rows[0].n, 0, `${name}.${column} still points at the deleted wedding`);
        }
    });

    it('a second submit that waited behind the first says the wedding was already deleted, not deleted twice', async () => {
        const kai = await registeredClient(app.baseUrl, 'Kai', 'kai@example.com');
        await kai.post('/settings/wedding', { name: 'Kai & Noa', wedding_date: '' });
        const { id } = await weddingOf('kai@example.com');

        // Hold the wedding's row as the first submit's transaction would, so the second one waits on it.
        const first = await app.pool.connect();
        try {
            await first.query('BEGIN;');
            await first.query('SELECT id FROM weddings WHERE id = $1 FOR UPDATE;', [id]);
            const second = kai.post('/settings/wedding/delete', { confirm_name: 'Kai & Noa' });
            const waiting = async () =>
                (
                    await q(
                        `SELECT count(*)::int AS n FROM pg_stat_activity
                          WHERE wait_event_type = 'Lock' AND query LIKE '%FROM weddings WHERE id = $1 FOR UPDATE%'
                            AND pid <> pg_backend_pid();`
                    )
                ).rows[0].n > 0;
            for (let tries = 0; tries < 100 && !(await waiting()); tries += 1) {
                await new Promise((resolve) => setTimeout(resolve, 20));
            }
            await first.query('DELETE FROM weddings WHERE id = $1;', [id]);
            await first.query('COMMIT;');

            const response = await second;
            assert.equal(response.status, 302);
            assert.equal(response.location, '/');
            const page = (await kai.get('/welcome')).body;
            assert.match(page, /was already deleted/);
            assert.doesNotMatch(page, /You deleted/);
        } finally {
            first.release();
        }
    });
});
