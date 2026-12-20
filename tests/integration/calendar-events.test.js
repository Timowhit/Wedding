import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

/** The agenda's HTML for one day on /calendar. */
const agendaDay = (html, day) => {
    const start = html.indexOf(`id="day-${day}"`);
    assert.ok(start >= 0, `agenda day ${day}`);
    const end = html.indexOf('class="agenda__day"', start + 1);
    return html.slice(start, end < 0 ? html.indexOf('</ol>', start) : end);
};

describe('calendar events: added, edited and deleted from the calendar', { skip: skipWithoutDb }, () => {
    let app;
    let ana; // owner of "Ana and Luis"
    let zoe; // another couple, and a viewer of Ana's wedding
    let anaWedding;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    const event = (fields) => ({
        title: 'Bridal fair',
        starts_on: '2027-03-20',
        starts_at: '10:00',
        ends_at: '11:30',
        location: 'Expo hall',
        notes: '',
        wedding_id: '',
        ...fields
    });

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        zoe = await registeredClient(app.baseUrl, 'Zoe', 'zoe@example.com');
        anaWedding = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                 WHERE u.email = 'ana@example.com' AND wm.role = 'owner';`
            )
        ).wedding_id;
        await q(`UPDATE weddings SET name = 'Ana and Luis' WHERE id = $1;`, [anaWedding]);
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role)
             SELECT $1, id, 'viewer' FROM users WHERE email = 'zoe@example.com';`,
            [anaWedding]
        );
        await ana.get('/calendar');
        await zoe.get('/calendar');
    });
    after(() => app?.close());

    it('a personal event is added from the calendar and shows only for its owner', async () => {
        const response = await ana.post('/calendar/events', event());
        assert.equal(response.status, 302);
        assert.equal(response.location, '/calendar?month=2027-03');
        const saved = await one(`SELECT * FROM calendar_events WHERE title = 'Bridal fair';`);
        assert.ok(saved);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM appointments;`)).n, 0);

        const day = agendaDay((await ana.get('/calendar?month=2027-03')).body, '2027-03-20');
        assert.match(textOf(day), /Bridal fair/);
        assert.match(textOf(day), /Your event/);
        assert.doesNotMatch(textOf((await zoe.get('/calendar?month=2027-03')).body), /Bridal fair/);
    });

    it('a personal event can run past midnight (CLD-002)', async () => {
        const late = event({ title: 'Late fair teardown', starts_at: '22:00', ends_at: '00:30' });
        assert.equal((await ana.post('/calendar/events', late)).status, 302);
        const saved = await one(
            `SELECT to_char(starts_at, 'HH24:MI') AS starts, to_char(ends_at, 'HH24:MI') AS ends FROM calendar_events WHERE title = 'Late fair teardown';`
        );
        assert.deepEqual(saved, { starts: '22:00', ends: '00:30' });
        await q(`DELETE FROM calendar_events WHERE title = 'Late fair teardown';`);
    });

    it('an event added to a wedding becomes one of its appointments, logged in that wedding', async () => {
        const response = await ana.post(
            '/calendar/events',
            event({ title: 'Cake tasting', starts_on: '2027-03-22', location: '', wedding_id: anaWedding })
        );
        assert.equal(response.location, '/calendar?month=2027-03');
        const appointment = await one(`SELECT wedding_id, location FROM appointments WHERE title = 'Cake tasting';`);
        assert.equal(appointment.wedding_id, anaWedding);
        assert.equal(appointment.location, null);
        const logged = await one(`SELECT wedding_id FROM activity_log WHERE key = 'appointments.added';`);
        assert.equal(logged?.wedding_id, anaWedding);
        assert.match(textOf(agendaDay((await ana.get('/calendar?month=2027-03')).body, '2027-03-22')), /Cake tasting/);
    });

    it('wrong values are shown again, and only weddings the person can edit are offered', async () => {
        const response = await ana.post(
            '/calendar/events',
            event({ title: '', starts_on: '2027-02-30', ends_at: '09:00' })
        );
        assert.equal(response.status, 400);
        for (const field of ['title', 'starts_on', 'ends_at']) {
            assert.match(response.body, new RegExp(`id="event-${field}"[^>]*aria-invalid="true"`), field);
        }
        assert.match(response.body, /value="Expo hall"/);

        // Zoe only views Ana's wedding: it isn't offered, and a forged choice is refused.
        const page = (await zoe.get('/calendar')).body;
        const forSelect = page.slice(
            page.indexOf('id="event-wedding_id"'),
            page.indexOf('</select>', page.indexOf('id="event-wedding_id"'))
        );
        assert.match(forSelect, /<option value="">/);
        assert.doesNotMatch(forSelect, new RegExp(`<option value="${anaWedding}"`));
        const forged = await zoe.post('/calendar/events', event({ title: 'Sneaky', wedding_id: anaWedding }));
        assert.equal(forged.status, 400);
        const select = forged.body.match(/<select id="event-wedding_id"[^>]*>/)[0];
        assert.equal(select.match(/aria-describedby=/g).length, 1, 'one aria-describedby (CLD-025)');
        assert.match(select, /aria-describedby="event-wedding-hint event-errors"/);
        assert.equal(await one(`SELECT id FROM appointments WHERE title = 'Sneaky';`), undefined);
        assert.equal(await one(`SELECT id FROM calendar_events WHERE title = 'Sneaky';`), undefined);
    });

    it('a personal event is edited from the calendar', async () => {
        const { id } = await one(`SELECT id FROM calendar_events WHERE title = 'Bridal fair';`);
        const page = await ana.get(`/calendar/events/${id}/edit`);
        assert.equal(page.status, 200);
        assert.match(page.body, /value="Bridal fair"/);
        const saved = await ana.post(
            `/calendar/events/${id}/edit`,
            event({ title: 'Spring bridal fair', starts_on: '2027-04-02', starts_at: '', ends_at: '' })
        );
        assert.equal(saved.location, '/calendar?month=2027-04');
        const row = await one(
            `SELECT title, to_char(starts_on, 'YYYY-MM-DD') AS day, starts_at FROM calendar_events WHERE id = $1;`,
            [id]
        );
        assert.deepEqual(row, { title: 'Spring bridal fair', day: '2027-04-02', starts_at: null });
        const noTitle = await ana.post(`/calendar/events/${id}/edit`, event({ title: '' }));
        assert.equal(noTitle.status, 400);
        assert.match(noTitle.body, /data-confirm="Delete “Spring bridal fair”\?"/, 'names the stored title (CLD-025)');
        assert.equal((await zoe.get(`/calendar/events/${id}/edit`)).status, 404);
        assert.equal((await zoe.post(`/calendar/events/${id}/edit`, event({ title: 'Taken' }))).status, 404);
    });

    it('an appointment is edited from the calendar, keeping what the form does not show', async () => {
        await q(`UPDATE appointments SET attendees = 'Ana, Luis' WHERE title = 'Cake tasting';`);
        const { id } = await one(`SELECT id FROM appointments WHERE title = 'Cake tasting';`);
        const day = agendaDay((await ana.get('/calendar?month=2027-03')).body, '2027-03-22');
        assert.match(day, new RegExp(`href="/calendar/appointments/${id}/edit"`));
        // Zoe sees the appointment (she views the wedding) but can't change it.
        const zoeDay = agendaDay((await zoe.get('/calendar?month=2027-03')).body, '2027-03-22');
        assert.match(textOf(zoeDay), /Cake tasting/);
        assert.doesNotMatch(zoeDay, /\/edit"/);
        assert.equal((await zoe.get(`/calendar/appointments/${id}/edit`)).status, 404);
        assert.equal((await zoe.post(`/calendar/appointments/${id}/delete`)).status, 404);

        const page = await ana.get(`/calendar/appointments/${id}/edit`);
        assert.equal(page.status, 200);
        assert.match(textOf(page.body), /Ana and Luis/);
        const saved = await ana.post(
            `/calendar/appointments/${id}/edit`,
            event({ title: 'Cake tasting at Bloom', starts_on: '2027-03-23', starts_at: '14:00', ends_at: '15:00' })
        );
        assert.equal(saved.location, '/calendar?month=2027-03');
        const row = await one(
            `SELECT title, attendees, to_char(starts_at, 'HH24:MI') AS at FROM appointments WHERE id = $1;`,
            [id]
        );
        assert.deepEqual(row, { title: 'Cake tasting at Bloom', attendees: 'Ana, Luis', at: '14:00' });
    });

    it('events and appointments are deleted from the calendar', async () => {
        const personal = await one(`SELECT id FROM calendar_events WHERE title = 'Spring bridal fair';`);
        const appointment = await one(`SELECT id FROM appointments WHERE title = 'Cake tasting at Bloom';`);
        assert.equal((await zoe.post(`/calendar/events/${personal.id}/delete`)).status, 404);
        assert.equal(
            (await ana.post(`/calendar/events/${personal.id}/delete`, { return_to: '/calendar?month=2027-04' }))
                .location,
            '/calendar?month=2027-04'
        );
        assert.equal(await one(`SELECT id FROM calendar_events WHERE id = $1;`, [personal.id]), undefined);
        assert.equal(
            (
                await ana.post(`/calendar/appointments/${appointment.id}/delete`, {
                    return_to: '/calendar?month=2027-03'
                })
            ).location,
            '/calendar?month=2027-03'
        );
        assert.equal(await one(`SELECT id FROM appointments WHERE id = $1;`, [appointment.id]), undefined);
    });
});
