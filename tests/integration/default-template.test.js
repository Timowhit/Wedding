import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('a planner’s default wedding template', { skip: skipWithoutDb }, () => {
    let app;
    let pia; // planner
    let pete; // another planner
    let cora; // a couple
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const templateId = async (name) => (await one(`SELECT id FROM templates WHERE name = $1;`, [name])).id;
    const defaultOf = async (email) =>
        (await one(`SELECT default_template_id AS id FROM users WHERE email = $1;`, [email])).id;
    const tasksOfWedding = async (name) =>
        (
            await q(
                `SELECT t.text FROM checklist_tasks t JOIN weddings w ON w.id = t.wedding_id
                 WHERE w.name = $1 ORDER BY t.text;`,
                [name]
            )
        ).rows.map((row) => row.text);
    const addLead = async (name) => {
        await pia.post('/leads', {
            name,
            email: '',
            phone: '',
            wedding_date: '',
            guests: '',
            budget: '',
            source: '',
            follow_up_on: '',
            notes: '',
            stage: 'contract'
        });
        return (await one(`SELECT id FROM leads WHERE name = $1;`, [name])).id;
    };

    before(async () => {
        app = await startTestApp();
        pia = await registeredClient(app.baseUrl, 'Pia', 'pia@example.com');
        pete = await registeredClient(app.baseUrl, 'Pete', 'pete@example.com');
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await q(`UPDATE users SET account_type = 'planner' WHERE email IN ('pia@example.com', 'pete@example.com');`);
        // Pia's first wedding, with one task, saved as a whole-wedding template.
        await q(
            `INSERT INTO checklist_tasks (wedding_id, text, category)
             SELECT wm.wedding_id, 'Walk the venue', 'Venue' FROM wedding_members wm
             JOIN users u ON u.id = wm.user_id WHERE u.email = 'pia@example.com';`
        );
        await pia.get('/templates');
        await pia.post('/templates/wedding', { name: 'Full service' });
        await cora.get('/templates');
        await pete.get('/templates');
    });
    after(() => app?.close());

    it('a planner marks a whole-wedding template as their default', async () => {
        const id = await templateId('Full service');
        assert.match((await pia.get('/templates')).body, /Use for new client weddings/);
        assert.equal((await pia.post(`/templates/${id}/default`, { default: 'on' })).location, '/templates');
        const page = (await pia.get('/templates')).body;
        assert.match(textOf(page), /New client weddings and booked leads now start from “Full service”\./);
        assert.match(textOf(page), /Full service Default for new client weddings/);
        assert.match(page, /aria-label="Stop using Full service as the default"/);
        assert.equal(await defaultOf('pia@example.com'), id);
    });

    it('booking a lead preselects it, and uses it when the form sends no choice', async () => {
        const lead = await addLead('Jo & Kim');
        const page = (await pia.get(`/leads/${lead}`)).body;
        assert.match(page, new RegExp(`<option value="${await templateId('Full service')}" selected>`));
        await pia.post(`/leads/${lead}/book`, {});
        assert.deepEqual(await tasksOfWedding('Jo & Kim'), ['Walk the venue']);
    });

    it('choosing "an empty wedding" still starts empty', async () => {
        const lead = await addLead('Ray & Sol');
        await pia.get(`/leads/${lead}`);
        await pia.post(`/leads/${lead}/book`, { template_id: '' });
        assert.deepEqual(await tasksOfWedding('Ray & Sol'), []);
    });

    it('"Add a client wedding" preselects and uses it too', async () => {
        assert.match(
            (await pia.get('/planner')).body,
            new RegExp(`<option value="${await templateId('Full service')}" selected>`)
        );
        await pia.post('/planner/weddings', { name: 'Lee & Max', wedding_date: '' });
        assert.deepEqual(await tasksOfWedding('Lee & Max'), ['Walk the venue']);
    });

    it('only its planner can make it a default; a couple has no such button', async () => {
        const id = await templateId('Full service');
        assert.equal((await pete.post(`/templates/${id}/default`, { default: 'on' })).status, 404);
        assert.equal(await defaultOf('pete@example.com'), null);
        assert.equal((await pete.post(`/templates/${id}/default`, { default: 'off' })).status, 404);
        assert.equal(await defaultOf('pia@example.com'), id, "another planner can't clear it");

        await q(
            `INSERT INTO templates (user_id, kind, name, items)
             SELECT id, 'wedding', 'Our plan', '{}'::jsonb FROM users WHERE email = 'cora@example.com';`
        );
        const coras = await templateId('Our plan');
        assert.doesNotMatch((await cora.get('/templates')).body, /\/default"/);
        assert.notEqual((await cora.post(`/templates/${coras}/default`, { default: 'on' })).status, 302);
        assert.equal(await defaultOf('cora@example.com'), null);
    });

    it('it can be turned off, and deleting the template clears it', async () => {
        const id = await templateId('Full service');
        await pia.post(`/templates/${id}/default`, { default: 'off' });
        assert.match(textOf((await pia.get('/templates')).body), /no longer start from “Full service”/);
        assert.equal(await defaultOf('pia@example.com'), null);

        await pia.post(`/templates/${id}/default`, { default: 'on' });
        await pia.post(`/templates/${id}/delete`, {});
        assert.equal(await defaultOf('pia@example.com'), null);
        const lead = await addLead('Ivy & Ben');
        await pia.get(`/leads/${lead}`);
        await pia.post(`/leads/${lead}/book`, {});
        assert.deepEqual(await tasksOfWedding('Ivy & Ben'), []);
    });
});
