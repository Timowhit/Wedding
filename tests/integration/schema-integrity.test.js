import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const FOREIGN_KEY_VIOLATION = '23503';

describe('schema integrity', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let mine;
    let theirs;
    let anaId;
    let olaId;
    const q = (sql, params) => app.pool.query(sql, params);
    const weddingOf = async (email) =>
        (
            await q(
                `SELECT wm.wedding_id AS id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                 WHERE u.email = $1 AND wm.role = 'owner';`,
                [email]
            )
        ).rows[0].id;
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        await registeredClient(app.baseUrl, 'Ola', 'ola@example.com');
        mine = await weddingOf('ana@example.com');
        theirs = await weddingOf('ola@example.com');
        anaId = (await one(`SELECT id FROM users WHERE email = 'ana@example.com';`)).id;
        olaId = (await one(`SELECT id FROM users WHERE email = 'ola@example.com';`)).id;
    });
    after(() => app?.close());

    it('every foreign key to weddings cascades or sets null, so deleting a wedding never fails on a new table', async () => {
        const keys = await q(
            `SELECT conrelid::regclass::text AS tbl, conname, confdeltype
             FROM pg_constraint
             WHERE contype = 'f' AND confrelid = 'weddings'::regclass
             ORDER BY 1, 2;`
        );
        assert.ok(keys.rows.length > 20, 'found the wedding tables');
        const wrong = keys.rows.filter((key) => !['c', 'n'].includes(key.confdeltype));
        assert.deepEqual(wrong, [], 'each listed key would block or break deleting a wedding');
    });

    describe('links stay inside one wedding (CLD-007, CLD-010)', () => {
        let theirVendor;
        let theirBlock;
        let myVendor;
        let myBlock;

        before(async () => {
            theirVendor = (
                await one(
                    `INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'Their DJ', 'DJ') RETURNING id;`,
                    [theirs]
                )
            ).id;
            theirBlock = (
                await one(`INSERT INTO hotel_blocks (wedding_id, name) VALUES ($1, 'Their hotel') RETURNING id;`, [
                    theirs
                ])
            ).id;
            myVendor = (
                await one(`INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'My DJ', 'DJ') RETURNING id;`, [
                    mine
                ])
            ).id;
            myBlock = (
                await one(`INSERT INTO hotel_blocks (wedding_id, name) VALUES ($1, 'My hotel') RETURNING id;`, [mine])
            ).id;
        });

        const refused = (promise) => assert.rejects(promise, (err) => err.code === FOREIGN_KEY_VIOLATION);

        it("refuses an appointment linked to another wedding's vendor", async () => {
            await refused(
                q(
                    `INSERT INTO appointments (wedding_id, title, starts_on, vendor_id) VALUES ($1, 'Tasting', '2027-01-10', $2);`,
                    [mine, theirVendor]
                )
            );
            const ok = await one(
                `INSERT INTO appointments (wedding_id, title, starts_on, vendor_id) VALUES ($1, 'Tasting', '2027-01-10', $2) RETURNING id;`,
                [mine, myVendor]
            );
            await refused(q(`UPDATE appointments SET vendor_id = $1 WHERE id = $2;`, [theirVendor, ok.id]));
        });

        it("refuses a guest placed in another wedding's hotel block", async () => {
            await refused(
                q(`INSERT INTO guests (wedding_id, name, hotel_block_id) VALUES ($1, 'Lia', $2);`, [mine, theirBlock])
            );
            const ok = await one(
                `INSERT INTO guests (wedding_id, name, hotel_block_id) VALUES ($1, 'Lia', $2) RETURNING id;`,
                [mine, myBlock]
            );
            await refused(q(`UPDATE guests SET hotel_block_id = $1 WHERE id = $2;`, [theirBlock, ok.id]));
        });

        it("refuses a vendor member or vendor invite for another wedding's vendor", async () => {
            await refused(
                q(`INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) VALUES ($1, $2, 'vendor', $3);`, [
                    mine,
                    olaId,
                    theirVendor
                ])
            );
            await refused(
                q(
                    `INSERT INTO wedding_invites (wedding_id, invited_by, invited_email, role, vendor_id)
                     VALUES ($1, $2, 'dj@example.com', 'vendor', $3);`,
                    [mine, anaId, theirVendor]
                )
            );
            await q(
                `INSERT INTO wedding_invites (wedding_id, invited_by, invited_email, role, vendor_id)
                 VALUES ($1, $2, 'dj@example.com', 'vendor', $3);`,
                [mine, anaId, myVendor]
            );
        });

        it('deleting a vendor or hotel block still clears or removes what pointed at it', async () => {
            const vendor = (
                await one(
                    `INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'Band', 'Music') RETURNING id;`,
                    [mine]
                )
            ).id;
            const appointment = (
                await one(
                    `INSERT INTO appointments (wedding_id, title, starts_on, vendor_id) VALUES ($1, 'Sound check', '2027-01-11', $2) RETURNING id;`,
                    [mine, vendor]
                )
            ).id;
            await q(
                `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) VALUES ($1, $2, 'vendor', $3);`,
                [mine, olaId, vendor]
            );
            await q(`DELETE FROM vendors WHERE id = $1;`, [vendor]);
            assert.equal(
                (await one(`SELECT vendor_id FROM appointments WHERE id = $1;`, [appointment])).vendor_id,
                null
            );
            assert.equal(
                (await q(`SELECT 1 FROM wedding_members WHERE wedding_id = $1 AND user_id = $2;`, [mine, olaId]))
                    .rowCount,
                0
            );

            const block = (
                await one(`INSERT INTO hotel_blocks (wedding_id, name) VALUES ($1, 'Inn') RETURNING id;`, [mine])
            ).id;
            const guest = (
                await one(
                    `INSERT INTO guests (wedding_id, name, hotel_block_id) VALUES ($1, 'Rui', $2) RETURNING id;`,
                    [mine, block]
                )
            ).id;
            await q(`DELETE FROM hotel_blocks WHERE id = $1;`, [block]);
            assert.equal((await one(`SELECT hotel_block_id FROM guests WHERE id = $1;`, [guest])).hotel_block_id, null);
        });

        it('the vendor and hotel pages still work through the app', async () => {
            await ana.get('/vendors');
            const added = await ana.post('/vendors', {
                name: 'Florist Co',
                category: 'Florist',
                status: 'Researching'
            });
            assert.equal(added.status, 302);
            const hotel = await ana.post('/hotels', { name: 'Seaside Inn', rooms: '10' });
            assert.equal(hotel.status, 302);
            const block = (
                await one(`SELECT id FROM hotel_blocks WHERE wedding_id = $1 AND name = 'Seaside Inn';`, [mine])
            ).id;
            const guest = (await one(`SELECT id FROM guests WHERE wedding_id = $1 AND name = 'Lia';`, [mine])).id;
            await ana.get('/hotels');
            const placed = await ana.post(`/hotels/${block}/guests`, { guest_id: guest });
            assert.equal(placed.status, 302);
            assert.equal(
                (await one(`SELECT hotel_block_id FROM guests WHERE id = $1;`, [guest])).hotel_block_id,
                block
            );
        });
    });

    describe('templates never reach back into weddings that used them (CLD-069)', () => {
        const snapshot = async (weddingId) =>
            (
                await q(
                    `SELECT
                       (SELECT json_agg(text || '@' || COALESCE(to_char(due_date, 'YYYY-MM-DD'), '-') ORDER BY text)
                          FROM checklist_tasks WHERE wedding_id = $1) AS tasks,
                       (SELECT json_agg(title ORDER BY starts_at, title) FROM schedule_items WHERE wedding_id = $1) AS schedule,
                       (SELECT json_agg(COALESCE(builtin_key, name) || '=' || COALESCE(planned::text, '-')
                                        ORDER BY COALESCE(builtin_key, name))
                          FROM budget_categories WHERE wedding_id = $1) AS budget,
                       (SELECT json_agg(name || ':' || category ORDER BY name) FROM vendors WHERE wedding_id = $1) AS vendors;`,
                    [weddingId]
                )
            ).rows[0];
        let source;
        let target;

        before(async () => {
            await q(`UPDATE users SET account_type = 'planner' WHERE email = 'ana@example.com';`);
            await ana.post('/weddings', { name: 'Template source', wedding_date: '2027-06-12' });
            await ana.post('/weddings', { name: 'Uses the template', wedding_date: '2027-09-18' });
            source = (await one(`SELECT id FROM weddings WHERE name = 'Template source';`)).id;
            target = (await one(`SELECT id FROM weddings WHERE name = 'Uses the template';`)).id;
            await q(
                `INSERT INTO checklist_tasks (wedding_id, text, category, due_date)
                   VALUES ($1, 'Book the venue', 'Venue', '2026-12-12'), ($1, 'Order flowers', 'Flowers', '2027-05-12');
                 `.replaceAll('$1', `'${source}'`)
            );
            await q(
                `INSERT INTO schedule_items (wedding_id, starts_at, title) VALUES ($1, '15:00', 'Ceremony');
                 INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'Bloom Florals', 'Florist');`.replaceAll(
                    '$1',
                    `'${source}'`
                )
            );
            await ana.post('/wedding/switch', { wedding_id: source, return_to: '/templates' });
            await ana.get('/templates');
            assert.equal((await ana.post('/templates/wedding', { name: 'House style' })).location, '/templates');
        });

        const templateId = async () => (await one(`SELECT id FROM templates WHERE name = 'House style';`)).id;

        it('editing, renaming and deleting a template leaves the wedding it was applied to as it was', async () => {
            await ana.post('/wedding/switch', { wedding_id: target, return_to: '/templates' });
            await ana.get('/templates');
            assert.equal((await ana.post(`/templates/${await templateId()}/apply`, {})).location, '/');
            const applied = await snapshot(target);
            assert.equal(applied.tasks.length, 2, 'the template was applied');
            assert.deepEqual(applied.vendors, ['Bloom Florals:Florist']);

            // Change the master: the source wedding changes and is saved again under the same name.
            await q(
                `UPDATE checklist_tasks SET text = 'Book the castle', due_date = '2027-01-01' WHERE wedding_id = $1 AND text = 'Book the venue';
                 `.replaceAll('$1', `'${source}'`)
            );
            await q(`UPDATE vendors SET name = 'Other Florist' WHERE wedding_id = $1;`, [source]);
            await q(`DELETE FROM schedule_items WHERE wedding_id = $1;`, [source]);
            await ana.post('/wedding/switch', { wedding_id: source, return_to: '/templates' });
            await ana.get('/templates');
            assert.equal((await ana.post('/templates/wedding', { name: 'House style' })).location, '/templates');
            const replaced = (await one(`SELECT items FROM templates WHERE name = 'House style';`)).items;
            assert.ok(
                replaced.tasks.some((task) => task.text === 'Book the castle'),
                'the template itself did change'
            );
            assert.deepEqual(await snapshot(target), applied, 'replacing the template changed nothing in the wedding');

            await ana.get('/templates');
            await ana.post(`/templates/${await templateId()}/rename`, { name: 'Renamed style' });
            assert.deepEqual(await snapshot(target), applied, 'renaming changed nothing');

            const id = (await one(`SELECT id FROM templates WHERE name = 'Renamed style';`)).id;
            await ana.get('/templates');
            await ana.post(`/templates/${id}/delete`, {});
            assert.equal((await q(`SELECT 1 FROM templates WHERE id = $1;`, [id])).rowCount, 0, 'deleted');
            assert.deepEqual(await snapshot(target), applied, 'deleting changed nothing');
        });
    });
});
