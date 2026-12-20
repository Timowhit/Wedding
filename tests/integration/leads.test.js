import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { todayIso } from '../../src/utils/today.js';
import { EMAIL_MAX } from '../../src/validators/common.js';
import { WEDDING_NAME_MAX } from '../../src/constants.js';

const PASSWORD = 'correct horse battery';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

const registerPlanner = async (baseUrl, name, email) => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: '',
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return client;
};

/** The text of one stage's column on /leads. */
const stageColumn = (html, stage) => {
    const start = html.indexOf(`data-stage="${stage}"`);
    assert.ok(start >= 0, `column ${stage}`);
    const end = html.indexOf('data-stage="', start + 1);
    return textOf(html.slice(start, end < 0 ? undefined : end));
};

/** The HTML of the card of the lead with this name on /leads. */
const cardOf = (html, name) => {
    const at = html.lastIndexOf(`>${name}</a>`);
    assert.ok(at >= 0, `card ${name}`);
    return html.slice(html.lastIndexOf('<li', at), html.indexOf('</li>', at));
};

describe('planner leads: from inquiry to a booked client wedding', { skip: skipWithoutDb }, () => {
    let app;
    let pia; // planner
    let pete; // another planner
    let cora; // a couple, not a planner
    const today = todayIso();
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const leadNamed = async (name) => one(`SELECT * FROM leads WHERE name = $1;`, [name]);

    const addLead = (client, fields) =>
        client.post('/leads', {
            email: '',
            phone: '',
            wedding_date: '',
            guests: '',
            budget: '',
            source: '',
            follow_up_on: '',
            notes: '',
            stage: 'inquiry',
            ...fields
        });

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com');
        pete = await registerPlanner(app.baseUrl, 'Pete', 'pete@example.com');
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await pia.get('/leads');
    });
    after(() => app?.close());

    it('a planner adds a lead; it shows under its stage with its details', async () => {
        const response = await addLead(pia, {
            name: 'Sam & Alex',
            email: 'Sam@Example.com',
            phone: '555 0100',
            wedding_date: '2027-09-18',
            guests: '120',
            budget: '35,000',
            source: 'Instagram',
            notes: 'Barn venue, outdoor ceremony'
        });
        assert.equal(response.status, 302);
        assert.equal(response.location, '/leads');

        const lead = await leadNamed('Sam & Alex');
        assert.equal(lead.stage, 'inquiry');
        assert.equal(lead.email, 'sam@example.com');
        assert.equal(lead.guests, 120);
        assert.equal(Number(lead.budget), 35000);

        const page = (await pia.get('/leads')).body;
        const inquiry = stageColumn(page, 'inquiry');
        assert.match(inquiry, /Sam & Alex/);
        assert.match(inquiry, /September 18, 2027/);
        assert.match(inquiry, /120 guests/);
        assert.match(inquiry, /Instagram/);
    });

    it('wrong values are shown again with what was typed', async () => {
        const response = await addLead(pia, {
            name: '',
            email: 'not-an-email',
            wedding_date: '2027-02-30',
            guests: 'lots',
            budget: 'a lot',
            follow_up_on: 'soon',
            stage: 'booked'
        });
        assert.equal(response.status, 400);
        for (const field of ['name', 'email', 'wedding_date', 'guests', 'budget', 'follow_up_on', 'stage']) {
            assert.match(response.body, new RegExp(`id="lead-${field}"[^>]*aria-invalid="true"`), field);
        }
        assert.match(response.body, /value="not-an-email"/);
        assert.match(response.body, /value="lots"/);
    });

    it('a lead moves along the stages, and can be lost and reopened', async () => {
        const { id } = await leadNamed('Sam & Alex');
        assert.equal((await pia.post(`/leads/${id}/stage`, { stage: 'consultation' })).location, '/leads');
        assert.match(stageColumn((await pia.get('/leads')).body, 'consultation'), /Sam & Alex/);
        assert.doesNotMatch(stageColumn((await pia.get('/leads')).body, 'inquiry'), /Sam & Alex/);

        await pia.post(`/leads/${id}/stage`, { stage: 'lost' });
        assert.equal((await leadNamed('Sam & Alex')).stage, 'lost');
        assert.match(stageColumn((await pia.get('/leads')).body, 'lost'), /Sam & Alex/);

        await pia.post(`/leads/${id}/stage`, { stage: 'proposal' });
        assert.equal((await leadNamed('Sam & Alex')).stage, 'proposal');
        assert.match(textOf((await pia.get('/leads')).body), /Moved to “Proposal sent”/);
    });

    it('"Move" on the stage a lead is already in changes nothing and announces nothing', async () => {
        const { id, updated_at: before } = await leadNamed('Sam & Alex');
        const response = await pia.post(`/leads/${id}/stage`, { stage: 'proposal' });
        assert.equal(response.location, '/leads');
        assert.doesNotMatch(textOf((await pia.get('/leads')).body), /Moved to/);
        assert.deepEqual((await leadNamed('Sam & Alex')).updated_at, before);
    });

    it('the name and email fields are limited like a wedding name and an email', async () => {
        const page = (await pia.get('/leads')).body;
        assert.match(page, new RegExp(`id="lead-name" name="name" required maxlength="${WEDDING_NAME_MAX}"`));
        assert.match(page, new RegExp(`name="email" maxlength="${EMAIL_MAX}"`));
        const tooLong = await addLead(pia, { name: 'x'.repeat(WEDDING_NAME_MAX + 1) });
        assert.equal(tooLong.status, 400);
    });

    it('"booked" is never picked as a stage: only booking makes a wedding', async () => {
        const { id } = await leadNamed('Sam & Alex');
        assert.equal((await pia.post(`/leads/${id}/stage`, { stage: 'booked' })).status, 404);
        assert.equal((await leadNamed('Sam & Alex')).stage, 'proposal');
    });

    it('a follow-up on or before today is marked, and counted on the planner dashboard', async () => {
        await addLead(pia, { name: 'Due today', follow_up_on: today });
        await addLead(pia, { name: 'Later on', follow_up_on: '2099-01-01' });
        const page = (await pia.get('/leads')).body;
        assert.match(cardOf(page, 'Due today'), /lead--due/);
        // Said in words too, not only by the card's colour.
        assert.match(textOf(cardOf(page, 'Due today')), /Follow-up due:/);
        assert.doesNotMatch(textOf(cardOf(page, 'Later on')), /Follow-up due/);
        assert.doesNotMatch(cardOf(page, 'Later on'), /lead--due/);
        const dashboard = (await pia.get('/planner')).body;
        assert.match(textOf(dashboard), /1 lead to follow up/);
        // The whole card is the link, like the couple dashboard's cards.
        assert.match(
            dashboard,
            /<a class="stat-card stat-card--link" href="\/leads"><span class="stat-value">1<\/span>/
        );
    });

    it('a lost lead is never due, whatever its follow-up date', async () => {
        await addLead(pia, { name: 'Lost cause', follow_up_on: today, stage: 'lost' });
        const card = cardOf((await pia.get('/leads')).body, 'Lost cause');
        assert.doesNotMatch(card, /lead--due/);
        assert.doesNotMatch(textOf(card), /Follow-up/);
        assert.match(textOf((await pia.get('/planner')).body), /1 lead to follow up/);
        await pia.post(`/leads/${(await leadNamed('Lost cause')).id}/delete`);
    });

    it('a lead is edited on its own page', async () => {
        const { id } = await leadNamed('Later on');
        const page = await pia.get(`/leads/${id}`);
        assert.equal(page.status, 200);
        assert.match(page.body, /value="Later on"/);
        const saved = await pia.post(`/leads/${id}/edit`, {
            name: 'Jo & Kim',
            email: 'jo@example.com',
            phone: '',
            wedding_date: '2027-06-05',
            guests: '80',
            budget: '20000',
            source: 'Referral from the Barn',
            follow_up_on: '',
            notes: 'Wants a June date',
            stage: 'contract'
        });
        assert.equal(saved.location, `/leads/${id}`);
        const lead = await one(`SELECT * FROM leads WHERE id = $1;`, [id]);
        assert.equal(lead.name, 'Jo & Kim');
        assert.equal(lead.stage, 'contract');
        assert.equal(lead.follow_up_on, null);
        assert.equal((await pia.post(`/leads/${id}/edit`, { name: '', stage: 'contract' })).status, 400);
    });

    it('booking a lead creates the client wedding from it and opens it', async () => {
        const { id } = await leadNamed('Jo & Kim');
        const booked = await pia.post(`/leads/${id}/book`, { template_id: '' });
        assert.equal(booked.location, '/');
        // Pia's first client wedding claims her founding planner number, and says so.
        assert.match(textOf((await pia.get('/')).body), /You’re founding planner #\d+/);

        const lead = await one(`SELECT * FROM leads WHERE id = $1;`, [id]);
        assert.equal(lead.stage, 'booked');
        assert.ok(lead.wedding_id);
        const wedding = await one(
            `SELECT w.name, to_char(w.wedding_date, 'YYYY-MM-DD') AS date, w.planner_managed, wm.role
             FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
             JOIN users u ON u.id = wm.user_id AND u.email = 'pia@example.com' WHERE w.id = $1;`,
            [lead.wedding_id]
        );
        assert.deepEqual(wedding, { name: 'Jo & Kim', date: '2027-06-05', planner_managed: true, role: 'owner' });
        const limit = await one(`SELECT total FROM budget_limits WHERE wedding_id = $1;`, [lead.wedding_id]);
        assert.equal(Number(limit.total), 20000);
        // The new wedding is the active one.
        assert.match((await pia.get('/')).body, /Jo &amp; Kim/);

        const column = stageColumn((await pia.get('/leads')).body, 'booked');
        assert.match(column, /Jo & Kim/);
        assert.match((await pia.get('/leads')).body, new RegExp(`action="/planner/weddings/${lead.wedding_id}/open"`));
    });

    it('a booked lead shows its details read-only, with the date, budget and the notes’ line breaks', async () => {
        const { id } = await leadNamed('Jo & Kim');
        await q(`UPDATE leads SET notes = 'Wants a June date' || chr(10) || 'Barn or garden' WHERE id = $1;`, [id]);
        const page = (await pia.get(`/leads/${id}`)).body;
        const details = textOf(page.slice(page.indexOf('id="details-heading"')));
        assert.match(details, /Wedding date Saturday, June 5, 2027/);
        assert.match(details, /20,000/);
        assert.match(page, /<dd class="preserve-lines">Wants a June date\nBarn or garden<\/dd>/);
        assert.doesNotMatch(page, new RegExp(`action="/leads/${id}/edit"`));
        const edit = await pia.post(`/leads/${id}/edit`, { name: 'Renamed', stage: 'contract' });
        assert.equal(edit.status, 404);
        assert.equal((await leadNamed('Jo & Kim')).stage, 'booked');
    });

    it('a lead is booked only once', async () => {
        const { id } = await leadNamed('Jo & Kim');
        // A double click or a retry opens the wedding already booked instead of a 404.
        const again = await pia.post(`/leads/${id}/book`, { template_id: '' });
        assert.equal(again.status, 302);
        assert.equal(again.location, '/');
        const count = await one(`SELECT COUNT(*)::int AS n FROM weddings WHERE name = 'Jo & Kim';`);
        assert.equal(count.n, 1);
        assert.equal((await pia.post(`/leads/${id}/stage`, { stage: 'inquiry' })).status, 404);
    });

    it('booking can start the wedding from one of the planner’s wedding templates', async () => {
        await addLead(pia, { name: 'Templated pair', wedding_date: '2027-10-10' });
        // The active wedding (Jo & Kim, just booked) with one task, saved as a whole-wedding template.
        const source = (await leadNamed('Jo & Kim')).wedding_id;
        await q(`INSERT INTO checklist_tasks (wedding_id, text) VALUES ($1, 'Book the florist');`, [source]);
        await pia.get('/templates');
        assert.equal((await pia.post('/templates/wedding', { name: 'Full service' })).location, '/templates');
        const template = await one(`SELECT id FROM templates WHERE name = 'Full service';`);
        assert.match((await pia.get(`/leads/${(await leadNamed('Templated pair')).id}`)).body, /Full service/);
        const { id } = await leadNamed('Templated pair');
        await pia.post(`/leads/${id}/book`, { template_id: template.id });
        const weddingId = (await leadNamed('Templated pair')).wedding_id;
        const task = await one(`SELECT text FROM checklist_tasks WHERE wedding_id = $1;`, [weddingId]);
        assert.equal(task?.text, 'Book the florist');
        // No budget on the lead: no budget limit on the wedding.
        assert.equal(await one(`SELECT total FROM budget_limits WHERE wedding_id = $1;`, [weddingId]), undefined);
    });

    it('another planner’s template is not used: the wedding starts empty and says so', async () => {
        const template = await one(`SELECT id FROM templates WHERE name = 'Full service';`);
        await pete.get('/leads');
        // His first booking claims his founding number (that flash wins), so book one before.
        await addLead(pete, { name: 'Pete first' });
        await pete.post(`/leads/${(await leadNamed('Pete first')).id}/book`, { template_id: '' });
        await addLead(pete, { name: 'Pete pair' });
        const { id } = await leadNamed('Pete pair');
        assert.equal((await pete.post(`/leads/${id}/book`, { template_id: template.id })).location, '/');
        const weddingId = (await leadNamed('Pete pair')).wedding_id;
        assert.ok(weddingId);
        const tasks = await one(`SELECT COUNT(*)::int AS n FROM checklist_tasks WHERE wedding_id = $1;`, [weddingId]);
        assert.equal(tasks.n, 0);
        assert.match(textOf((await pete.get('/')).body), /template you chose could not be found/);
    });

    it('"Open wedding" is not offered once the planner is no longer a member of it', async () => {
        const lead = await leadNamed('Templated pair');
        await q(
            `DELETE FROM wedding_members WHERE wedding_id = $1
               AND user_id = (SELECT id FROM users WHERE email = 'pia@example.com');`,
            [lead.wedding_id]
        );
        const open = new RegExp(`action="/planner/weddings/${lead.wedding_id}/open"`);
        assert.doesNotMatch((await pia.get(`/leads/${lead.id}`)).body, open);
        const card = cardOf((await pia.get('/leads')).body, 'Templated pair');
        assert.doesNotMatch(card, open);
        assert.doesNotMatch(card, /action="\/leads\/[^"]*\/stage"/, 'still booked, so not movable either');
    });

    it('a booked lead whose wedding was deleted can be edited and booked again', async () => {
        await addLead(pia, { name: 'Gone pair', wedding_date: '2027-05-01', budget: '9000' });
        const { id } = await leadNamed('Gone pair');
        await pia.post(`/leads/${id}/book`, { template_id: '' });
        await q(`DELETE FROM weddings WHERE id = $1;`, [(await leadNamed('Gone pair')).wedding_id]);

        const page = await pia.get(`/leads/${id}`);
        assert.equal(page.status, 200);
        assert.match(textOf(page.body), /wedding booked from this lead was deleted/);
        assert.match(page.body, new RegExp(`action="/leads/${id}/book"`));
        assert.match(cardOf((await pia.get('/leads')).body, 'Gone pair'), new RegExp(`action="/leads/${id}/stage"`));

        assert.equal((await pia.post(`/leads/${id}/stage`, { stage: 'contract' })).location, '/leads');
        assert.equal((await leadNamed('Gone pair')).stage, 'contract');
        await pia.post(`/leads/${id}/book`, { template_id: '' });
        const rebooked = await leadNamed('Gone pair');
        assert.equal(rebooked.stage, 'booked');
        assert.ok(rebooked.wedding_id);
    });

    it('leads are private to their planner, and only planners have them', async () => {
        const { id } = await leadNamed('Due today');
        assert.doesNotMatch((await pete.get('/leads')).body, /Due today/);
        assert.equal((await pete.get(`/leads/${id}`)).status, 404);
        await pete.get('/leads');
        for (const path of [`/leads/${id}/edit`, `/leads/${id}/stage`, `/leads/${id}/book`, `/leads/${id}/delete`]) {
            assert.equal((await pete.post(path, { name: 'Taken', stage: 'lost', template_id: '' })).status, 404, path);
        }
        assert.equal((await leadNamed('Due today')).stage, 'inquiry');
        assert.equal((await cora.get('/leads')).status, 404);
    });

    it('a planner deletes a lead; a booked lead’s wedding stays', async () => {
        const due = await leadNamed('Due today');
        assert.equal((await pia.post(`/leads/${due.id}/delete`)).location, '/leads');
        assert.equal(await leadNamed('Due today'), undefined);

        const booked = await leadNamed('Jo & Kim');
        await pia.post(`/leads/${booked.id}/delete`);
        assert.ok(await one(`SELECT id FROM weddings WHERE id = $1;`, [booked.wedding_id]));
    });
});
