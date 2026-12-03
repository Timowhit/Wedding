import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('appointment calendar files', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let flo;
    let outsider;
    let weddingId;
    let walkthrough;
    let tasting;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        const bloom = (
            await one(`INSERT INTO vendors (wedding_id, name) VALUES ($1, 'Bloom') RETURNING id;`, [weddingId])
        ).id;
        walkthrough = (
            await one(
                `INSERT INTO appointments (wedding_id, title, starts_on, starts_at, location, attendees, notes, vendor_id)
                 VALUES ($1, 'Flower walkthrough', '2027-05-01', '10:00', 'Hill House', 'Ana, Luis', 'Bring photos', $2) RETURNING id;`,
                [weddingId, bloom]
            )
        ).id;
        tasting = (
            await one(
                `INSERT INTO appointments (wedding_id, title, starts_on) VALUES ($1, 'Cake tasting', '2027-05-02') RETURNING id;`,
                [weddingId]
            )
        ).id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, bloom]
        );
        await flo.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('each appointment has an "Add to calendar" link to its .ics file', async () => {
        const page = await ana.get('/appointments');
        assert.match(
            page.body,
            new RegExp(
                `<a href="/appointments/${walkthrough}/calendar.ics" aria-label="Add to calendar: Flower walkthrough">`
            ),
            'no download attribute, so phones open their calendar; the name starts with the visible text'
        );
        const file = await ana.get(`/appointments/${walkthrough}/calendar.ics`);
        assert.equal(file.status, 200);
        assert.match(file.headers.get('content-type'), /^text\/calendar/);
        assert.match(file.headers.get('content-disposition'), /^inline; filename\*=UTF-8''Flower%20walkthrough\.ics$/);
        assert.match(file.headers.get('cache-control'), /no-store/);
        assert.match(file.body, /SUMMARY:Flower walkthrough/);
        assert.match(file.body, /DTSTART:20270501T100000Z/);
        assert.match(file.body, /SEQUENCE:0/);
        assert.match(file.body, /LOCATION:Hill House/);
        assert.match(file.body, /DESCRIPTION:With Ana\\, Luis\\n\\nBring photos/);
    });

    it('an untimed appointment is all-day; editing one raises its SEQUENCE', async () => {
        assert.match((await ana.get(`/appointments/${tasting}/calendar.ics`)).body, /DTSTART;VALUE=DATE:20270502/);
        await ana.get(`/appointments/${tasting}/edit`);
        await q(
            `UPDATE appointments SET created_at = NOW() - INTERVAL '1 hour', updated_at = NOW() - INTERVAL '1 hour' WHERE id = $1;`,
            [tasting]
        );
        await ana.post(`/appointments/${tasting}/edit`, {
            title: 'Cake tasting',
            starts_on: '2027-05-02',
            starts_at: '14:00'
        });
        const body = (await ana.get(`/appointments/${tasting}/calendar.ics`)).body;
        assert.match(body, /DTSTART:20270502T140000Z/);
        assert.ok(Number(/SEQUENCE:(\d+)/.exec(body)[1]) >= 3600);
    });

    it('a slash in the title does not cut the file name', async () => {
        await q(`UPDATE appointments SET title = 'Venue A/B visit' WHERE id = $1;`, [walkthrough]);
        const file = await ana.get(`/appointments/${walkthrough}/calendar.ics`);
        assert.match(file.headers.get('content-disposition'), /Venue%20A-B%20visit\.ics$/);
        await q(`UPDATE appointments SET title = 'Flower walkthrough' WHERE id = $1;`, [walkthrough]);
    });

    it('a vendor gets only the appointments linked to them', async () => {
        assert.equal((await flo.get(`/appointments/${walkthrough}/calendar.ics`)).status, 200);
        assert.equal((await flo.get(`/appointments/${tasting}/calendar.ics`)).status, 404);
    });

    it('other weddings, and ids that are not ids, get 404', async () => {
        await outsider.get('/');
        assert.equal((await outsider.get(`/appointments/${tasting}/calendar.ics`)).status, 404);
        assert.equal((await ana.get('/appointments/nope/calendar.ics')).status, 404);
    });
});
