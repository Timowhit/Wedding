import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';
import { dueDateFrom } from '../../src/validators/templates.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('a booked vendor gets its standard checklist tasks', { skip: skipWithoutDb }, () => {
    let app;
    let owner;
    let viewer;
    let outsider;
    let weddingId;
    const today = todayIso();
    const weddingIso = `${Number(today.slice(0, 4)) + 1}-06-12`;
    const q = (sql, params) => app.pool.query(sql, params);
    const vendorId = async (name) => (await q(`SELECT id FROM vendors WHERE name = $1;`, [name])).rows[0].id;
    const tasksFor = async (name, wedding = weddingId) =>
        (
            await q(
                `SELECT text, category, to_char(due_date, 'YYYY-MM-DD') AS due, priority FROM checklist_tasks
                 WHERE wedding_id = $1 AND text LIKE '%' || $2 ORDER BY due_date NULLS LAST, text;`,
                [wedding, name]
            )
        ).rows;
    const addVendor = (client, fields) =>
        client.post('/vendors', {
            category: 'Florist',
            phone: '',
            email: '',
            website: '',
            notes: '',
            status: 'Researching',
            ...fields
        });

    before(async () => {
        app = await startTestApp();
        owner = await registeredClient(app.baseUrl, 'Olive', 'olive@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vic', 'vic@example.com');
        outsider = await registeredClient(app.baseUrl, 'Otto', 'otto@example.com');
        weddingId = (
            await q(
                `UPDATE weddings SET wedding_date = $1 WHERE id = (
                   SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                   WHERE u.email = 'olive@example.com') RETURNING id;`,
                [weddingIso]
            )
        ).rows[0].id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role)
             SELECT $1, id, 'viewer' FROM users WHERE email = 'vic@example.com';
             `.replace('$1', `'${weddingId}'`)
        );
        await owner.get('/vendors');
    });
    after(() => app?.close());

    it('the status button adds deposit, final payment and arrival tasks, dated from the wedding day', async () => {
        await addVendor(owner, { name: 'Bloom', category: 'Florist' });
        assert.deepEqual(await tasksFor('Bloom'), [], 'a vendor being researched gets no tasks');

        const booked = await owner.post(`/vendors/${await vendorId('Bloom')}/status`, { status: 'Booked' });
        assert.equal(booked.location, '/vendors');
        assert.match(
            textOf((await owner.get('/vendors')).body),
            /Bloom is booked: 3 tasks were added to the checklist\./
        );
        assert.deepEqual(await tasksFor('Bloom'), [
            { text: 'Pay the deposit to Bloom', category: 'Flowers', due: dueDateFrom(today, -7), priority: 'high' },
            {
                text: 'Make the final payment to Bloom',
                category: 'Flowers',
                due: dueDateFrom(weddingIso, 30),
                priority: 'high'
            },
            {
                text: 'Confirm arrival time with Bloom',
                category: 'Flowers',
                due: dueDateFrom(weddingIso, 7),
                priority: 'normal'
            }
        ]);
        assert.match(textOf((await owner.get('/checklist')).body), /Confirm arrival time with Bloom/);
    });

    it('booking again never doubles the tasks, and deleted tasks stay deleted while it stays booked', async () => {
        const id = await vendorId('Bloom');
        await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
        assert.match(textOf((await owner.get('/vendors')).body), /Status for Bloom updated\./);

        await q(`DELETE FROM checklist_tasks WHERE wedding_id = $1 AND text = 'Pay the deposit to Bloom';`, [
            weddingId
        ]);
        await owner.post(`/vendors/${id}/edit`, {
            name: 'Bloom',
            category: 'Florist',
            phone: '555-0100',
            email: '',
            website: '',
            notes: '',
            status: 'Booked'
        });
        assert.equal((await tasksFor('Bloom')).length, 2, 'saving a booked vendor adds nothing');

        // Unbooked and booked again: the missing one comes back, the others are not duplicated.
        await owner.post(`/vendors/${id}/status`, { status: 'Contacted' });
        await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
        assert.match(
            textOf((await owner.get('/vendors')).body),
            /Bloom is booked: 1 task was added to the checklist\./
        );
        assert.equal((await tasksFor('Bloom')).length, 3);
    });

    it('a vendor added as Booked, or booked on its edit form, gets the tasks too', async () => {
        await addVendor(owner, { name: 'Shutter Co', category: 'Photographer', status: 'Booked' });
        assert.match(
            textOf((await owner.get('/vendors')).body),
            /Shutter Co is booked: 3 tasks were added to the checklist\./
        );
        assert.deepEqual(
            (await tasksFor('Shutter Co')).map((task) => task.category),
            ['Photography', 'Photography', 'Photography']
        );

        await addVendor(owner, { name: 'Wheels', category: 'Transportation', status: 'Contacted' });
        await owner.post(`/vendors/${await vendorId('Wheels')}/edit`, {
            name: 'Wheels',
            category: 'Transportation',
            phone: '',
            email: '',
            website: '',
            notes: '',
            status: 'Booked'
        });
        assert.deepEqual(
            (await tasksFor('Wheels')).map((task) => task.category),
            ['Other', 'Other', 'Other']
        );
    });

    it('accepting a proposal and booking at its amount adds the tasks', async () => {
        await addVendor(owner, { name: 'Sweet Tiers', category: 'Cake' });
        const vendor = await vendorId('Sweet Tiers');
        const proposal = (
            await q(
                `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, amount) VALUES ($1, $2, 'Three tiers', 650)
                 RETURNING id;`,
                [weddingId, vendor]
            )
        ).rows[0].id;
        await owner.get(`/vendors/${vendor}`);
        await owner.post(`/proposals/${proposal}/status`, { status: 'accepted', use_amount: 'on' });
        assert.match(
            textOf((await owner.get(`/vendors/${vendor}`)).body),
            /Three tiers accepted: the vendor is booked at \$650\.00, the budget counts it, and 3 tasks were added to the checklist\./
        );
        assert.equal((await tasksFor('Sweet Tiers')).length, 3);
    });

    it('nobody else can book a vendor into tasks: a viewer is refused, another wedding gets a 404', async () => {
        await addVendor(owner, { name: 'Quiet Strings', category: 'DJ / Band' });
        const id = await vendorId('Quiet Strings');
        await viewer.get('/vendors');
        const asViewer = await viewer.post(`/vendors/${id}/status`, { status: 'Booked' });
        assert.notEqual(asViewer.status, 302);
        await outsider.get('/vendors');
        assert.equal((await outsider.post(`/vendors/${id}/status`, { status: 'Booked' })).status, 404);
        assert.deepEqual(await tasksFor('Quiet Strings'), []);
        assert.equal((await q(`SELECT status FROM vendors WHERE id = $1;`, [id])).rows[0].status, 'Researching');
    });

    it('a wedding that is already over gets no new tasks', async () => {
        await q(`UPDATE weddings SET wedding_date = $2 WHERE id = $1;`, [weddingId, dueDateFrom(today, 1)]);
        await addVendor(owner, { name: 'Late Band', category: 'DJ / Band', status: 'Booked' });
        assert.match(textOf((await owner.get('/vendors')).body), /Late Band added\./);
        assert.deepEqual(await tasksFor('Late Band'), []);
        await q(`UPDATE weddings SET wedding_date = $2 WHERE id = $1;`, [weddingId, weddingIso]);
    });

    it('a vendor already paid gets no deposit task (CLD-051)', async () => {
        await addVendor(owner, { name: 'Paid Cakes', category: 'Florist' });
        const id = await vendorId('Paid Cakes');
        await q(`INSERT INTO vendor_payments (wedding_id, vendor_id, amount, paid_on) VALUES ($1, $2, 200, $3);`, [
            weddingId,
            id,
            today
        ]);
        await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
        assert.deepEqual(
            (await tasksFor('Paid Cakes')).map((task) => task.text),
            ['Make the final payment to Paid Cakes', 'Confirm arrival time with Paid Cakes']
        );
    });

    it('when the tasks cannot be added, the vendor is not left booked without them (CLD-051)', async () => {
        await addVendor(owner, { name: 'Broken Lights', category: 'Florist' });
        const id = await vendorId('Broken Lights');
        await q(`CREATE OR REPLACE FUNCTION refuse_task() RETURNS trigger AS $$
                 BEGIN RAISE EXCEPTION 'no tasks today'; END; $$ LANGUAGE plpgsql;`);
        await q(
            `CREATE TRIGGER refuse_task BEFORE INSERT ON checklist_tasks FOR EACH ROW EXECUTE FUNCTION refuse_task();`
        );
        try {
            const response = await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
            assert.equal(response.status, 500);
        } finally {
            await q(`DROP TRIGGER refuse_task ON checklist_tasks; DROP FUNCTION refuse_task();`);
        }
        assert.equal((await q(`SELECT status FROM vendors WHERE id = $1;`, [id])).rows[0].status, 'Researching');
        await owner.get('/vendors');
        await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
        assert.equal((await tasksFor('Broken Lights')).length, 3, 'booking again works once tasks can be added');
    });

    it('a renamed vendor keeps its tasks under the new name and booking again adds no second set (CLD-051)', async () => {
        await addVendor(owner, { name: 'Rosebud', category: 'Florist' });
        const id = await vendorId('Rosebud');
        await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
        await q(
            `UPDATE checklist_tasks SET text = 'Ring the florist' WHERE wedding_id = $1 AND text = 'Confirm arrival time with Rosebud';`,
            [weddingId]
        );

        await owner.post(`/vendors/${id}/edit`, {
            name: 'Rosebud Studio',
            category: 'Florist',
            phone: '',
            email: '',
            website: '',
            notes: '',
            status: 'Booked'
        });
        assert.deepEqual(
            (await tasksFor('Rosebud Studio')).map((task) => task.text),
            ['Pay the deposit to Rosebud Studio', 'Make the final payment to Rosebud Studio'],
            'tasks still naming the vendor follow the rename'
        );
        assert.deepEqual(await tasksFor('Rosebud'), [], 'nothing is left under the old name');

        await owner.post(`/vendors/${id}/status`, { status: 'Contacted' });
        await owner.post(`/vendors/${id}/status`, { status: 'Booked' });
        assert.match(textOf((await owner.get('/vendors')).body), /Status for Rosebud Studio updated\./);
        const linked = await q(`SELECT text FROM checklist_tasks WHERE vendor_id = $1 ORDER BY text;`, [id]);
        assert.deepEqual(
            linked.rows.map((row) => row.text),
            ['Make the final payment to Rosebud Studio', 'Pay the deposit to Rosebud Studio', 'Ring the florist'],
            'a reworded task still counts as the arrival task'
        );

        await owner.post(`/vendors/${id}/delete`, {});
        assert.equal((await q(`SELECT count(*)::int AS n FROM vendors WHERE id = $1;`, [id])).rows[0].n, 0);
        assert.equal(
            (await tasksFor('Rosebud Studio')).length,
            2,
            'deleting the vendor keeps its tasks, no longer linked'
        );
    });

    it("a task linked to another wedding's vendor is never added (CLD-051)", async () => {
        const { addTasksIfMissing } = await import('../../src/models/checklist.js');
        await addVendor(owner, { name: 'Foreign Band', category: 'DJ / Band' });
        await outsider.get('/vendors');
        const otherWedding = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                 WHERE u.email = 'otto@example.com';`
            )
        ).rows[0].wedding_id;
        const added = await addTasksIfMissing(otherWedding, [
            {
                text: 'Pay the deposit to Foreign Band',
                category: 'Music',
                dueDate: null,
                priority: 'high',
                vendorId: await vendorId('Foreign Band'),
                vendorTask: 'deposit'
            }
        ]);
        assert.equal(added, 0);
        assert.deepEqual(await tasksFor('Foreign Band', otherWedding), []);
    });

    describe("the owner's own version of the tasks (CLD-051)", () => {
        const prefsForm = (fields) => ({
            task_deposit_on: 'on',
            task_deposit_text: '',
            task_deposit_days: '',
            task_finalPayment_on: 'on',
            task_finalPayment_text: '',
            task_finalPayment_days: '',
            task_confirmArrival_on: 'on',
            task_confirmArrival_text: '',
            task_confirmArrival_days: '',
            ...fields
        });
        after(() => q(`UPDATE users SET vendor_task_prefs = '{}' WHERE email = 'olive@example.com';`));

        it('Settings shows the standard tasks; a bad day count is refused and what was typed comes back', async () => {
            const page = (await owner.get('/settings')).body;
            assert.match(page, /action="\/settings\/vendor-tasks"/);
            assert.match(page, /placeholder="Pay the deposit to \{name\}"/);
            const refused = await owner.post('/settings/vendor-tasks', prefsForm({ task_deposit_days: '-2' }));
            assert.equal(refused.status, 400);
            assert.match(refused.body, /name="task_deposit_days" value="-2"/);
            assert.match(textOf(refused.body), /Enter a whole number of days from 0 to 365\./);
            const saved = await q(`SELECT vendor_task_prefs FROM users WHERE email = 'olive@example.com';`);
            assert.deepEqual(saved.rows[0].vendor_task_prefs, {}, 'nothing saved');
        });

        it('booking follows it: a task turned off, reworded with the name, and on other days', async () => {
            const saved = await owner.post(
                '/settings/vendor-tasks',
                prefsForm({
                    task_deposit_text: 'Retainer for {name}',
                    task_deposit_days: '2',
                    task_finalPayment_on: '',
                    task_confirmArrival_days: '3'
                })
            );
            assert.equal(saved.status, 302);
            await addVendor(owner, { name: 'Tune', category: 'Other' });
            await owner.post(`/vendors/${await vendorId('Tune')}/status`, { status: 'Booked' });
            assert.deepEqual(
                (await tasksFor('Tune')).map((task) => [task.text, task.due]),
                [
                    ['Retainer for Tune', dueDateFrom(today, -2)],
                    ['Confirm arrival time with Tune', dueDateFrom(weddingIso, 3)]
                ]
            );
        });

        it("someone else booking in the owner's wedding gets the owner's version, not their own", async () => {
            const editor = await registeredClient(app.baseUrl, 'Eda', 'eda@example.com');
            await q(
                `INSERT INTO wedding_members (wedding_id, user_id, role)
                 SELECT $1, id, 'editor' FROM users WHERE email = 'eda@example.com';`,
                [weddingId]
            );
            await editor.get('/settings');
            await editor.post('/settings/vendor-tasks', prefsForm({ task_confirmArrival_on: '' }));
            await editor.post('/wedding/switch', { wedding_id: weddingId });
            await editor.get('/vendors');
            await addVendor(editor, { name: 'Gleam', category: 'Other' });
            await editor.post(`/vendors/${await vendorId('Gleam')}/status`, { status: 'Booked' });
            assert.deepEqual(
                (await tasksFor('Gleam')).map((task) => task.text),
                ['Retainer for Gleam', 'Confirm arrival time with Gleam']
            );
        });
    });
});
