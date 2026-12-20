import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

/** The feed's path, read from /calendar, or null while sync is off. */
const feedPathOf = async (client) => {
    const match = (await client.get('/calendar')).body.match(
        /https?:\/\/[^"<\s]+(\/calendar\/feed\/[A-Za-z0-9_-]+\.ics)/
    );
    return match?.[1] ?? null;
};

/** iCalendar text with folded lines joined again. */
const unfold = (ics) => ics.replace(/\r\n /g, '');

describe('calendar sync: a private feed for Google, Apple and Outlook', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let zoe;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        zoe = await registeredClient(app.baseUrl, 'Zoe', 'zoe@example.com');
        const weddingOf = async (email) =>
            (
                await one(
                    `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                     WHERE u.email = $1 AND wm.role = 'owner';`,
                    [email]
                )
            ).wedding_id;
        const anaWedding = await weddingOf('ana@example.com');
        const zoeWedding = await weddingOf('zoe@example.com');
        await q(`UPDATE weddings SET name = 'Ana and Luis', wedding_date = '2027-06-12' WHERE id = $1;`, [anaWedding]);
        await q(`UPDATE weddings SET name = 'Zoe and Kai', wedding_date = '2027-06-20' WHERE id = $1;`, [zoeWedding]);
        await q(
            `INSERT INTO checklist_tasks (wedding_id, text, due_date, done) VALUES
             ($1, 'Send invitations', '2027-03-05', false), ($1, 'Done already', '2027-03-06', true),
             ($2, 'Zoe secret task', '2027-03-05', false);`,
            [anaWedding, zoeWedding]
        );
        await q(
            `INSERT INTO appointments (wedding_id, title, starts_on, starts_at, ends_at, location, notes)
             VALUES ($1, 'Cake tasting', '2027-03-22', '15:00', '16:00', 'Bloom Bakery', 'Private note');`,
            [anaWedding]
        );
        await ana.get('/calendar');
        await ana.post('/calendar/events', {
            title: 'Bridal fair',
            starts_on: '2027-03-20',
            starts_at: '',
            ends_at: '',
            location: '',
            notes: '',
            wedding_id: ''
        });
    });
    after(() => app?.close());

    it('sync is off until turned on; then the page gives the link to subscribe to', async () => {
        assert.equal(await feedPathOf(ana), null);
        assert.equal((await ana.post('/calendar/sync', { action: 'on' })).location, '/calendar');
        const path = await feedPathOf(ana);
        assert.match(path, /^\/calendar\/feed\/[A-Za-z0-9_-]{43}\.ics$/);
        assert.match((await ana.get('/calendar')).body, /webcal:\/\/[^"<\s]+\/calendar\/feed\//);
    });

    it('the feed holds the person’s dates, and nothing from weddings they are not in', async () => {
        const response = await new TestClient(app.baseUrl).get(await feedPathOf(ana));
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /^text\/calendar/);
        assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
        const ics = unfold(response.body);
        assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
        assert.match(ics, /X-WR-CALNAME:Forever Planner/);
        assert.match(
            ics,
            /SUMMARY:Wedding day: Ana and Luis\r\nDTSTART;VALUE=DATE:20270612|DTSTART;VALUE=DATE:20270612[\s\S]*?SUMMARY:Wedding day: Ana and Luis/
        );
        assert.match(ics, /SUMMARY:Task: Send invitations \(Ana and Luis\)/);
        assert.match(ics, /SUMMARY:Appointment: Cake tasting \(Ana and Luis\)/);
        assert.match(ics, /LOCATION:Bloom Bakery/);
        assert.match(ics, /SUMMARY:Bridal fair\r\n/);
        const appointment = await one(`SELECT id FROM appointments WHERE title = 'Cake tasting';`);
        assert.match(ics, new RegExp(`UID:appointment-${appointment.id}@forever-planner`));
        assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 4);
        for (const hidden of ['Done already', 'Zoe secret task', 'Zoe and Kai', 'Private note']) {
            assert.doesNotMatch(ics, new RegExp(hidden), hidden);
        }
    });

    it('a new link replaces the old one, turning sync off closes it, and back on keeps the link', async () => {
        const old = await feedPathOf(ana);
        await ana.post('/calendar/sync', { action: 'new' });
        const fresh = await feedPathOf(ana);
        assert.notEqual(fresh, old);
        const visitor = new TestClient(app.baseUrl);
        assert.equal((await visitor.get(old)).status, 404);
        assert.equal((await visitor.get(fresh)).status, 200);

        await ana.post('/calendar/sync', { action: 'off' });
        assert.equal(await feedPathOf(ana), null);
        assert.equal((await visitor.get(fresh)).status, 404);
        await ana.post('/calendar/sync', { action: 'on' });
        assert.equal(await feedPathOf(ana), fresh);
        assert.equal((await visitor.get('/calendar/feed/not-a-token.ics')).status, 404);
    });

    it('each person has their own feed', async () => {
        await zoe.post('/calendar/sync', { action: 'on' });
        const ics = unfold((await new TestClient(app.baseUrl).get(await feedPathOf(zoe))).body);
        assert.match(ics, /Zoe secret task/);
        assert.doesNotMatch(ics, /Ana and Luis|Bridal fair/);
    });

    it('a link can hold only some kinds, or one wedding; a wedding they are not in gives nothing (CLD-024)', async () => {
        const path = await feedPathOf(ana);
        const feed = async (query) => unfold((await new TestClient(app.baseUrl).get(`${path}${query}`)).body);
        const summaries = (ics) => [...ics.matchAll(/SUMMARY:([^\r]+)/g)].map((m) => m[1]).sort();

        assert.deepEqual(summaries(await feed('?kinds=appointment,event')), [
            'Appointment: Cake tasting (Ana and Luis)',
            'Bridal fair'
        ]);
        assert.deepEqual(summaries(await feed('?kinds=task,bogus')), ['Task: Send invitations (Ana and Luis)']);
        assert.equal(summaries(await feed('?kinds=bogus')).length, 4, 'nothing known: the whole calendar');

        const zoeWedding = (await one(`SELECT id FROM weddings WHERE name = 'Zoe and Kai';`)).id;
        const anaWedding = (await one(`SELECT id FROM weddings WHERE name = 'Ana and Luis';`)).id;
        const outsider = await feed(`?wedding=${zoeWedding}`);
        assert.match(outsider, /BEGIN:VCALENDAR/);
        assert.equal(summaries(outsider).length, 0, 'not her wedding: nothing from it');

        const own = summaries(await feed(`?wedding=${anaWedding}`));
        assert.ok(own.includes('Task: Send invitations (Ana and Luis)'));
        assert.ok(!own.includes('Bridal fair'), 'one wedding: personal events are left out');
        assert.equal((await new TestClient(app.baseUrl).get(`${path}?wedding=not-a-uuid`)).status, 200);
    });

    it('the calendar page builds those links with a form that works without JavaScript (CLD-024)', async () => {
        const anaId = (await one(`SELECT id FROM users WHERE email = 'ana@example.com';`)).id;
        const zoeWedding = (await one(`SELECT id FROM weddings WHERE name = 'Zoe and Kai';`)).id;
        await q(`INSERT INTO wedding_members (wedding_id, user_id, role) VALUES ($1, $2, 'viewer');`, [
            zoeWedding,
            anaId
        ]);
        try {
            const page = (await ana.get('/calendar')).body;
            const form = page.match(/<form method="get" action="\/calendar#sync-heading"[\s\S]*?<\/form>/)?.[0];
            assert.ok(form, 'the options form is there');
            assert.equal((form.match(/name="feed_kinds"[^>]*checked/g) ?? []).length, 7, 'everything ticked at first');
            assert.match(form, /<option value="[0-9a-f-]{36}"[^>]*>Zoe and Kai<\/option>/);

            const narrowed = (
                await ana.get(`/calendar?feed_kinds=appointment&feed_kinds=event&feed_wedding=${zoeWedding}`)
            ).body;
            assert.match(
                narrowed,
                new RegExp(`/calendar/feed/[A-Za-z0-9_-]{43}\\.ics\\?kinds=appointment,event&amp;wedding=${zoeWedding}`)
            );
            assert.match(narrowed, /webcal:\/\/[^"]+\?kinds=appointment,event/);
            const narrowedForm = narrowed.match(
                /<form method="get" action="\/calendar#sync-heading"[\s\S]*?<\/form>/
            )[0];
            assert.equal((narrowedForm.match(/name="feed_kinds"[^>]*checked/g) ?? []).length, 2);
            assert.match(narrowedForm, new RegExp(`<option value="${zoeWedding}" selected>`));

            const zoeFeed = unfold(
                (await new TestClient(app.baseUrl).get(`${await feedPathOf(ana)}?wedding=${zoeWedding}`)).body
            );
            assert.match(zoeFeed, /Wedding day: Zoe and Kai/, 'now a member: that wedding’s feed has its dates');
            assert.doesNotMatch(zoeFeed, /Ana and Luis/);
        } finally {
            await q(`DELETE FROM wedding_members WHERE wedding_id = $1 AND user_id = $2;`, [zoeWedding, anaId]);
        }
    });

    it('edited entries carry SEQUENCE and LAST-MODIFIED for strict calendar apps (CLD-025)', async () => {
        await q(
            `UPDATE appointments SET updated_at = created_at + INTERVAL '90 seconds' WHERE title = 'Cake tasting';`
        );
        const ics = unfold((await new TestClient(app.baseUrl).get(await feedPathOf(ana))).body);
        const eventOf = (summary) => ics.split('BEGIN:VEVENT').find((block) => block.includes(summary)) ?? '';
        assert.match(eventOf('Appointment: Cake tasting'), /SEQUENCE:90\r\nLAST-MODIFIED:\d{8}T\d{6}Z/);
        assert.match(eventOf('Task: Send invitations'), /SEQUENCE:\d+/);
        assert.match(eventOf('Bridal fair'), /SEQUENCE:\d+/);
        assert.doesNotMatch(eventOf('Wedding day'), /SEQUENCE/, 'the wedding day keeps no edit time of its own');
    });

    it('made-up feed tokens are counted per address, not one counter each (CLD-025)', async () => {
        const visitor = new TestClient(app.baseUrl);
        const statuses = [];
        for (let i = 0; i < 31; i += 1) statuses.push((await visitor.get(`/calendar/feed/junk-${i}.ics`)).status);
        // One made-up token was already tried above, from the same address.
        const refusedAt = statuses.indexOf(429);
        assert.ok(refusedAt >= 29, `30 junk requests in all are answered first (refused at ${refusedAt})`);
        assert.deepEqual([...new Set(statuses.slice(0, refusedAt))], [404]);
        assert.equal(statuses.at(-1), 429, 'then made-up tokens from that address are refused');
        assert.equal((await visitor.get(await feedPathOf(ana))).status, 200, 'a real feed has its own counter');
    });
});
