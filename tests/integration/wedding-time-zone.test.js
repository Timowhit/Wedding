import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { RSVP_TOKEN_BYTES } from '../../src/constants.js';
import { todayIso } from '../../src/utils/today.js';

// UTC-11 all year. Kiritimati is UTC+14, so its date is always one or two days ahead of the app's.
const APP_ZONE = 'Pacific/Pago_Pago';

/** iCalendar text with folded lines joined again. */
const unfold = (ics) => ics.replace(/\r\n /g, '');

/** The DTSTART and DTEND lines of the event with this summary. */
const timesOf = (ics, summary) => {
    const event = unfold(ics)
        .split('BEGIN:VEVENT')
        .find((block) => block.includes(`SUMMARY:${summary}\r\n`));
    assert.ok(event, `no event "${summary}"`);
    return {
        start: event.match(/DTSTART[^\r]*/)[0],
        end: event.match(/DTEND[^\r]*/)[0]
    };
};

describe('each wedding has its own time zone (CLD-082)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let zoe;
    let weddingId;
    let otherWeddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const setZone = (id, zone) => q('UPDATE weddings SET time_zone = $2 WHERE id = $1;', [id, zone]);
    const appointment = async (wedding, title, day, start, end = null) =>
        (
            await one(
                `INSERT INTO appointments (wedding_id, title, starts_on, starts_at, ends_at)
                 VALUES ($1, $2, $3, $4, $5) RETURNING id;`,
                [wedding, title, day, start, end]
            )
        ).id;
    const icsOf = async (id) => (await ana.get(`/appointments/${id}/calendar.ics`)).body;

    before(async () => {
        app = await startTestApp({ APP_TIME_ZONE: APP_ZONE });
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        zoe = await registeredClient(app.baseUrl, 'Zoe', 'zoe@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        otherWeddingId = (
            await one(
                `INSERT INTO weddings (name, wedding_date, time_zone) VALUES ('Beach wedding', '2027-02-01', 'Pacific/Auckland')
                 RETURNING id;`
            )
        ).id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = 'ana@example.com';`,
            [otherWeddingId]
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'zoe@example.com';`,
            [weddingId]
        );
        await zoe.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('a wedding without a zone of its own keeps the app zone, so nothing shifts', async () => {
        assert.equal((await one('SELECT time_zone FROM weddings WHERE id = $1;', [weddingId])).time_zone, null);
        const id = await appointment(weddingId, 'Venue visit', '2027-05-01', '10:00');
        assert.equal(timesOf(await icsOf(id), 'Venue visit').start, 'DTSTART:20270501T210000Z', '10 AM at UTC-11');
        const settings = await ana.get('/settings');
        assert.match(
            settings.body,
            /<option value="" selected>|<option value="">Same as the app \(Pacific\/Pago Pago\)/
        );
        assert.match(settings.body, /data-time-zone="Pacific\/Pago_Pago"/);
    });

    it('the owner picks the zone in Settings; it is saved in its proper spelling', async () => {
        const saved = await ana.post('/settings/wedding', {
            name: 'Ana & Luis',
            wedding_date: '2027-06-12',
            time_zone: 'europe/lisbon'
        });
        assert.equal(saved.status, 302);
        assert.equal(
            (await one('SELECT time_zone FROM weddings WHERE id = $1;', [weddingId])).time_zone,
            'Europe/Lisbon'
        );
        const page = await ana.get('/settings');
        assert.match(page.body, /<option value="Europe\/Lisbon" selected>Europe\/Lisbon<\/option>/);
        assert.match(page.body, /data-time-zone="Europe\/Lisbon"/, 'the wedding’s pages write times in its zone');
    });

    it('a zone that is not on the list, or a bare offset, is refused and kept in the form', async () => {
        for (const zone of ['Mars/Base', '+05:00']) {
            const refused = await ana.post('/settings/wedding', {
                name: 'Ana & Luis',
                wedding_date: '',
                time_zone: zone
            });
            assert.equal(refused.status, 400, zone);
            assert.match(refused.body, /Choose a time zone from the list\./);
            assert.match(refused.body, /id="wedding-time-zone" name="time_zone"\s+aria-invalid="true"/);
            assert.match(refused.body, new RegExp(`<option value="${zone.replace('+', '\\+')}" selected>`));
        }
        assert.equal(
            (await one('SELECT time_zone FROM weddings WHERE id = $1;', [weddingId])).time_zone,
            'Europe/Lisbon'
        );
    });

    it('members who are not the owner see the zone but cannot change it', async () => {
        const page = await zoe.get('/settings');
        assert.match(page.body, /<dt>Time zone<\/dt><dd>Europe\/Lisbon<\/dd>/);
        assert.doesNotMatch(page.body, /id="wedding-time-zone"/, 'no zone field in the details card');
        const tried = await zoe.post('/settings/wedding', { name: 'Hijack', wedding_date: '', time_zone: 'UTC' });
        assert.notEqual(tried.status, 200);
        assert.equal(
            (await one('SELECT time_zone FROM weddings WHERE id = $1;', [weddingId])).time_zone,
            'Europe/Lisbon'
        );
    });

    it('appointment times carry a note naming the wedding’s zone, for the browser to show (CLD-098)', async () => {
        await appointment(weddingId, 'Cake tasting', '2027-04-10', '15:00');
        const note =
            /<span class="zone-note" data-zone-note data-zone="Europe\/Lisbon" data-day="2027-04-10" hidden> \(Europe\/Lisbon time\)<\/span>/;
        assert.match((await ana.get('/appointments')).body, note);
        assert.match((await ana.get('/')).body, note, 'and on the dashboard');
    });

    it('calendar files follow the wedding’s daylight saving changes', async () => {
        const cases = [
            ['Before spring change', '2027-03-27', 'DTSTART:20270327T100000Z'],
            ['After spring change', '2027-03-28', 'DTSTART:20270328T090000Z'],
            ['Before autumn change', '2027-10-30', 'DTSTART:20271030T090000Z'],
            ['After autumn change', '2027-10-31', 'DTSTART:20271031T100000Z']
        ];
        for (const [title, day, start] of cases) {
            const id = await appointment(weddingId, title, day, '10:00');
            assert.equal(timesOf(await icsOf(id), title).start, start, title);
        }
    });

    it('an evening past midnight and a morning on the far side of the date line', async () => {
        await setZone(weddingId, 'Pacific/Auckland');
        const late = await appointment(weddingId, 'New year party', '2027-01-01', '23:30', '00:30');
        assert.deepEqual(timesOf(await icsOf(late), 'New year party'), {
            start: 'DTSTART:20270101T103000Z',
            end: 'DTEND:20270101T113000Z'
        });
        const morning = await appointment(weddingId, 'Breakfast', '2027-01-01', '09:00');
        assert.equal(
            timesOf(await icsOf(morning), 'Breakfast').start,
            'DTSTART:20261231T200000Z',
            '9 AM on New Year’s Day in Auckland is still the old year in UTC'
        );
        await setZone(weddingId, 'Europe/Lisbon');
    });

    it('the calendar feed puts each wedding’s appointments in that wedding’s zone', async () => {
        await appointment(weddingId, 'Lisbon tasting', '2027-03-22', '15:00', '16:00');
        await appointment(otherWeddingId, 'Beach walkthrough', '2027-03-22', '15:00', '16:00');
        await ana.get('/calendar');
        await ana.post('/calendar/events', {
            title: 'Bridal fair',
            starts_on: '2027-03-22',
            starts_at: '15:00',
            ends_at: '',
            location: '',
            notes: '',
            wedding_id: ''
        });
        await ana.post('/calendar/sync', { action: 'on' });
        const path = (await ana.get('/calendar')).body.match(
            /https?:\/\/[^"<\s]+(\/calendar\/feed\/[A-Za-z0-9_-]+\.ics)/
        )[1];
        const ics = (await new TestClient(app.baseUrl).get(path)).body;
        assert.equal(timesOf(ics, 'Appointment: Lisbon tasting (Ana & Luis)').start, 'DTSTART:20270322T150000Z');
        assert.equal(timesOf(ics, 'Appointment: Beach walkthrough (Beach wedding)').start, 'DTSTART:20270322T020000Z');
        assert.equal(timesOf(ics, 'Bridal fair').start, 'DTSTART:20270323T020000Z', 'own events stay in the app zone');
    });

    it('the activity log shows each change at the wedding’s day and time', async () => {
        await q(
            `INSERT INTO activity_log (wedding_id, actor_name, key, vars, created_at)
             VALUES ($1, 'Ana', 'guests.added', '{"name": "Tom"}', '2027-01-01T10:30:00Z');`,
            [weddingId]
        );
        await setZone(weddingId, 'Pacific/Kiritimati');
        assert.match((await ana.get('/activity')).body, /datetime="2027-01-02T00:30"/, 'UTC+14: already the next day');
        await setZone(weddingId, 'Europe/Lisbon');
        assert.match((await ana.get('/activity')).body, /datetime="2027-01-01T10:30"/);
    });

    it('RSVP answers close at the end of the closing day where the wedding is', async () => {
        const token = randomBytes(RSVP_TOKEN_BYTES).toString('base64url');
        await q(`INSERT INTO guests (wedding_id, name, rsvp_token) VALUES ($1, 'Cousin Rui', $2);`, [weddingId, token]);
        // The app's today; in Kiritimati that day is already over.
        await q('UPDATE weddings SET rsvp_closes_on = $2 WHERE id = $1;', [weddingId, todayIso(APP_ZONE)]);
        const visitor = new TestClient(app.baseUrl);

        await setZone(weddingId, null);
        assert.match((await visitor.get(`/rsvp/${token}`)).body, /name="attending"/, 'open in the app zone');

        await setZone(weddingId, 'Pacific/Kiritimati');
        const page = await visitor.get(`/rsvp/${token}`);
        assert.doesNotMatch(page.body, /name="attending"/, 'closed where the wedding is');
        assert.equal((await visitor.post(`/rsvp/${token}`, { attending: 'yes' })).status, 400);
        assert.equal((await one(`SELECT rsvp FROM guests WHERE name = 'Cousin Rui';`)).rsvp, 'Pending');
        await setZone(weddingId, 'Europe/Lisbon');
    });

    it('a couple chooses the zone when creating another wedding (CLD-098)', async () => {
        const welcome = await ana.get('/settings');
        assert.match(welcome.body, /id="new-wedding-time-zone"/);
        await ana.post('/weddings', { name: 'Lisbon party', wedding_date: '2027-08-01', time_zone: 'europe/lisbon' });
        const made = await one(`SELECT time_zone FROM weddings WHERE name = 'Lisbon party';`);
        assert.equal(made.time_zone, 'Europe/Lisbon', 'saved in its proper spelling');

        const refused = await ana.post('/weddings', { name: 'Offset party', wedding_date: '', time_zone: '+05:00' });
        assert.equal(refused.status, 400);
        assert.match(refused.body, /<option value="\+05:00" selected>/, 'the refused zone stays in the form');
        assert.equal((await one(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Offset party';`)).n, 0);

        await ana.post('/weddings', { name: 'App zone party', wedding_date: '', time_zone: '' });
        assert.equal((await one(`SELECT time_zone FROM weddings WHERE name = 'App zone party';`)).time_zone, null);
        // Creating a wedding opens it; the later tests act on the first one.
        await ana.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });

    it('a planner chooses the zone when adding a client wedding (CLD-098)', async () => {
        const password = 'correct horse battery staple';
        const planner = new TestClient(app.baseUrl);
        await planner.get('/register?as=planner');
        await planner.post('/register', {
            as: 'planner',
            name: 'Tara',
            email: 'tara@example.com',
            password,
            confirm_password: password
        });
        const dashboard = await planner.get('/planner');
        assert.match(dashboard.body, /<select id="time_zone" name="time_zone"/);
        await planner.post('/planner/weddings', {
            name: 'Kiri & Ben',
            wedding_date: '2027-03-01',
            time_zone: 'Pacific/Kiritimati'
        });
        const made = await one(`SELECT time_zone, planner_managed FROM weddings WHERE name = 'Kiri & Ben';`);
        assert.deepEqual(made, { time_zone: 'Pacific/Kiritimati', planner_managed: true });

        const refused = await planner.post('/planner/weddings', {
            name: 'Nowhere',
            wedding_date: '',
            time_zone: 'Mars/Olympus'
        });
        assert.equal(refused.status, 400);
        assert.match(refused.body, /aria-invalid="true" aria-describedby="time_zone-hint wedding-errors"/);
        assert.equal((await one(`SELECT count(*)::int AS n FROM weddings WHERE name = 'Nowhere';`)).n, 0);
    });

    it('clearing the zone goes back to the app zone', async () => {
        await ana.post('/settings/wedding', { name: 'Ana & Luis', wedding_date: '2027-06-12', time_zone: '' });
        assert.equal((await one('SELECT time_zone FROM weddings WHERE id = $1;', [weddingId])).time_zone, null);
    });

    it('views across weddings call an item overdue by the day where its wedding is (CLD-098)', async () => {
        const today = todayIso(APP_ZONE);
        const anaId = (await one(`SELECT id FROM users WHERE email = 'ana@example.com';`)).id;
        const island = (
            await one(
                `INSERT INTO weddings (name, time_zone, planner_managed) VALUES ('Island wedding', 'Pacific/Kiritimati', true)
                 RETURNING id;`
            )
        ).id;
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'owner');`, [island, anaId]);
        // The same items, due on the app's today, in a wedding at home and one already on tomorrow.
        for (const [wedding, label] of [
            [weddingId, 'Home'],
            [island, 'Island']
        ]) {
            await q('INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, $2, $3);', [
                wedding,
                `${label} task`,
                today
            ]);
            await q(`INSERT INTO decisions (wedding_id, title, status, due_date) VALUES ($1, $2, 'open', $3);`, [
                wedding,
                `${label} decision`,
                today
            ]);
            const vendor = (
                await one(`INSERT INTO vendors (wedding_id, name, status) VALUES ($1, $2, 'Booked') RETURNING id;`, [
                    wedding,
                    `${label} florist`
                ])
            ).id;
            await q('INSERT INTO vendor_payments (wedding_id, vendor_id, amount, due_date) VALUES ($1, $2, 100, $3);', [
                wedding,
                vendor,
                today
            ]);
        }
        const { findReminderDigest } = await import('../../src/models/reminders.js');
        const planner = await import('../../src/models/planner.js');
        const payments = await import('../../src/models/payments.js');

        const digest = await findReminderDigest(anaId, today);
        const byName = Object.fromEntries(digest.map((w) => [w.name, w]));
        assert.deepEqual(
            byName['Island wedding'].tasks.map((task) => task.overdue),
            [true]
        );
        assert.deepEqual(
            byName['Island wedding'].payments.map((p) => p.overdue),
            [true]
        );
        assert.deepEqual(
            byName['Ana & Luis'].tasks.filter((task) => task.text === 'Home task').map((task) => task.overdue),
            [false]
        );
        assert.deepEqual(
            byName['Ana & Luis'].payments.map((p) => p.overdue),
            [false]
        );

        const due = await payments.findPlannerPaymentsDue(anaId, { filter: 'overdue', today });
        assert.deepEqual(
            due.map((p) => p.vendor_name),
            ['Island florist']
        );
        assert.equal(await payments.countPlannerOverdue(anaId, today), 1);

        const risks = Object.fromEntries((await planner.findWeddingRiskCounts(anaId, today)).map((w) => [w.name, w]));
        assert.equal(risks['Island wedding'].overdue_tasks, 1);
        assert.equal(risks['Island wedding'].overdue_decisions, 1);
        assert.ok(risks['Island wedding'].today > today, 'the island is already on a later day');
        assert.equal(risks['Ana & Luis'].overdue_tasks, 0);
        assert.equal(risks['Ana & Luis'].today, today);

        const overview = Object.fromEntries(
            (await planner.findPlannerOverview(anaId, { when: 'all' }, today)).map((w) => [w.name, w])
        );
        assert.equal(overview['Island wedding'].overdue_tasks, 1);
        assert.ok(overview['Island wedding'].deadlines.every((d) => d.overdue));
        assert.equal(overview['Ana & Luis'].overdue_tasks, 0);
        assert.ok(overview['Ana & Luis'].deadlines.every((d) => !d.overdue));
        assert.equal((await planner.findPlannerWorkload(anaId, today)).overdueTasks, 1);
    });
});
