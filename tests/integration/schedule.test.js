import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('event-day schedule', { skip: skipWithoutDb }, () => {
    let app;
    let couple;
    let vendorId;
    const itemId = async (title) =>
        (await app.pool.query('SELECT id FROM schedule_items WHERE title = $1;', [title])).rows[0]?.id;

    before(async () => {
        app = await startTestApp();
        couple = await registeredClient(app.baseUrl, 'Eva', 'eva@example.com');
        await couple.get('/vendors');
        await couple.post('/vendors', {
            name: 'DJ Nova',
            category: 'DJ / Band',
            status: 'Booked',
            phone: '(555) 010-7788'
        });
        vendorId = (await app.pool.query(`SELECT id FROM vendors WHERE name = 'DJ Nova';`)).rows[0].id;
    });
    after(() => app?.close());

    it('adds items and shows them in time order with vendor contacts', async () => {
        await couple.get('/schedule');
        const first = await couple.post('/schedule', {
            starts_at: '15:00',
            ends_at: '15:45',
            title: 'Ceremony',
            location: 'Rose garden',
            vendor_id: vendorId,
            contact: '',
            notes: 'Chairs set by 14:00',
            contingency: 'Move into the barn if it rains'
        });
        assert.equal(first.location, '/schedule');
        await couple.post('/schedule', { starts_at: '13:30', title: 'Hair and makeup', vendor_id: '' });

        const page = await couple.get('/schedule');
        assert.ok(page.body.indexOf('Hair and makeup') < page.body.indexOf('Ceremony'), 'sorted by start time');
        assert.match(page.body, /href="tel:5550107788"/);
        assert.match(page.body, /DJ Nova/);
        assert.match(page.body, /Move into the barn if it rains/);
        assert.match(page.body, /3:00\s?PM/);
    });

    it("shows the vendor's included items, open in the print view", async () => {
        await app.pool.query(
            `UPDATE vendors SET contract_includes = 'Four hours of music and a ceremony mic' WHERE id = $1;`,
            [vendorId]
        );
        const page = (await couple.get('/schedule')).body;
        assert.match(page, /<details class="timeline__includes">\s*<summary>What&#39;s included<\/summary>/);
        assert.match(page, /Four hours of music and a ceremony mic/);
        assert.equal((page.match(/timeline__includes/g) ?? []).length, 1, 'only the item linked to the vendor');
        const print = (await couple.get('/schedule?print=1')).body;
        assert.match(print, /<details class="timeline__includes" open>/);
        await app.pool.query('UPDATE vendors SET contract_includes = NULL WHERE id = $1;', [vendorId]);
    });

    it('an end time earlier than the start ends the next day, on every view', async () => {
        await couple.get('/schedule');
        const added = await couple.post('/schedule', { starts_at: '22:00', ends_at: '01:30', title: 'Late party' });
        assert.equal(added.location, '/schedule');
        for (const path of ['/schedule', '/schedule?print=1', '/schedule/day']) {
            const page = (await couple.get(path)).body;
            const title = page.lastIndexOf('Late party');
            const item = page.slice(page.lastIndexOf('10:00', title), title);
            assert.match(item, /1:30\s?AM[\s\S]*next day/, path);
        }
        assert.equal((await couple.get('/schedule')).body.match(/\(next day\)/g)?.length, 1, 'only the overnight item');
        await couple.post(`/schedule/${await itemId('Late party')}/delete`);
    });

    // QA-001: a tester saw 7:00 to 9:00 shown as 12:00 AM to 9:00 PM. The times sent are shown
    // as entered on every event-day view, whatever the server's time zone or the page language.
    it('shows 7:00 to 9:00 in the morning and evening exactly as entered, on every view', async () => {
        const entries = [
            {
                starts_at: '07:00',
                ends_at: '09:00',
                title: 'Morning photos',
                en: /7:00\s?AM–9:00\s?AM/,
                other: '7:00–9:00'
            },
            {
                starts_at: '19:00',
                ends_at: '21:00',
                title: 'First dance',
                en: /7:00\s?PM–9:00\s?PM/,
                other: '19:00–21:00'
            }
        ];
        await couple.get('/schedule');
        for (const { title, starts_at: startsAt, ends_at: endsAt } of entries) {
            const added = await couple.post('/schedule', { starts_at: startsAt, ends_at: endsAt, title });
            assert.equal(added.location, '/schedule', title);
        }
        const stored = await app.pool.query(
            `SELECT title, to_char(starts_at, 'HH24:MI') AS s, to_char(ends_at, 'HH24:MI') AS e
             FROM schedule_items WHERE title = ANY($1) ORDER BY starts_at;`,
            [entries.map((entry) => entry.title)]
        );
        assert.deepEqual(
            stored.rows.map((row) => `${row.s}-${row.e}`),
            ['07:00-09:00', '19:00-21:00'],
            'saved as sent'
        );

        /** The time line of the item called `title` on a page (on day-of mode, in the list, not the changes). */
        const timeOf = (html, title) => {
            const list = html.indexOf('data-dayof-list');
            const page = list >= 0 ? html.slice(list) : html;
            const end = page.indexOf(title);
            const start = page.lastIndexOf('time">', end);
            return page
                .slice(start, end)
                .replace(/<[^>]*>/g, '')
                .replace(/\s+/g, ' ');
        };
        const originalZone = process.env.TZ;
        try {
            for (const zone of ['UTC', 'Pacific/Auckland', 'America/Los_Angeles']) {
                process.env.TZ = zone;
                for (const language of ['en', 'es', 'fr', 'pt']) {
                    await couple.post('/language', { language, return_to: '/schedule' });
                    for (const path of ['/schedule', '/schedule?print=1', '/schedule/day']) {
                        const page = (await couple.get(path)).body;
                        for (const entry of entries) {
                            const shown = timeOf(page, entry.title);
                            const label = `${entry.title} on ${path} in ${language}, server in ${zone}`;
                            if (language === 'en') assert.match(shown, entry.en, label);
                            else assert.match(shown, new RegExp(entry.other), label);
                            assert.doesNotMatch(shown, /12:00|0:00–|\(/, `${label}: no midnight, not "next day"`);
                        }
                    }
                }
            }
        } finally {
            if (originalZone === undefined) delete process.env.TZ;
            else process.env.TZ = originalZone;
            await couple.post('/language', { language: 'en', return_to: '/schedule' });
        }
        for (const { title } of entries) await couple.post(`/schedule/${await itemId(title)}/delete`);
    });

    // CLD-047: the clock's edges. Midnight is 12 AM (00:00), noon is 12 PM (12:00), a minute
    // before midnight stays on the same day, and an item ending at midnight ends the next day.
    it('shows midnight, noon and the last minute of the day as entered, in every language and view', async () => {
        const entries = [
            {
                starts_at: '00:00',
                ends_at: '00:30',
                title: 'Midnight snack',
                en: /^12:00\s?AM–12:30\s?AM$/,
                other: /^0?0:00–0?0:30$/
            },
            {
                starts_at: '12:00',
                ends_at: '12:45',
                title: 'Noon toast',
                en: /^12:00\s?PM–12:45\s?PM$/,
                other: /^12:00–12:45$/
            },
            { starts_at: '23:59', ends_at: '', title: 'Last call', en: /^11:59\s?PM$/, other: /^23:59$/ },
            {
                starts_at: '21:00',
                ends_at: '00:00',
                title: 'Dance floor',
                en: /^9:00\s?PM–12:00\s?AM \(next day\)$/,
                other: /^21:00–0?0:00 \(/
            }
        ];
        await couple.get('/schedule');
        for (const { title, starts_at: startsAt, ends_at: endsAt } of entries) {
            const added = await couple.post('/schedule', { starts_at: startsAt, ends_at: endsAt, title });
            assert.equal(added.location, '/schedule', title);
        }
        const timeOf = (html, title) => {
            const list = html.indexOf('data-dayof-list');
            const page = list >= 0 ? html.slice(list) : html;
            const end = page.indexOf(title);
            const start = page.lastIndexOf('time">', end);
            return page
                .slice(start + 'time">'.length, end)
                .replace(/<[^>]*>/g, '')
                .replace(/\s+/g, ' ')
                .trim();
        };
        try {
            for (const language of ['en', 'es', 'fr', 'pt']) {
                await couple.post('/language', { language, return_to: '/schedule' });
                for (const path of ['/schedule', '/schedule?print=1', '/schedule/day']) {
                    const page = (await couple.get(path)).body;
                    for (const entry of entries) {
                        const shown = timeOf(page, entry.title);
                        assert.match(
                            shown,
                            language === 'en' ? entry.en : entry.other,
                            `${entry.title} on ${path} in ${language}`
                        );
                    }
                }
            }
        } finally {
            await couple.post('/language', { language: 'en', return_to: '/schedule' });
        }
        // Midnight belongs to the night after the evening (CLD-016), so it comes after the last minute.
        const page = (await couple.get('/schedule')).body;
        assert.ok(page.indexOf('Noon toast') < page.indexOf('Dance floor'));
        assert.ok(page.indexOf('Dance floor') < page.indexOf('Last call'));
        assert.ok(page.indexOf('Last call') < page.indexOf('Midnight snack'));
        for (const { title } of entries) await couple.post(`/schedule/${await itemId(title)}/delete`);
    });

    it('editing an overnight item shows and keeps its times, still ending the next day (CLD-047)', async () => {
        await couple.get('/schedule');
        await couple.post('/schedule', { starts_at: '22:30', ends_at: '01:15', title: 'After party' });
        const id = await itemId('After party');
        const form = (await couple.get(`/schedule/${id}/edit`)).body;
        assert.match(form, /id="starts_at"[^>]*value="22:30"/);
        assert.match(form, /id="ends_at"[^>]*value="01:15"/);
        // Saving it unchanged, then moving only the title, keeps both times.
        const saved = await couple.post(`/schedule/${id}/edit`, {
            starts_at: '22:30',
            ends_at: '01:15',
            title: 'After party (barn)'
        });
        assert.equal(saved.location, '/schedule');
        const row = (
            await app.pool.query(
                `SELECT to_char(starts_at, 'HH24:MI') AS s, to_char(ends_at, 'HH24:MI') AS e FROM schedule_items WHERE id = $1;`,
                [id]
            )
        ).rows[0];
        assert.deepEqual(row, { s: '22:30', e: '01:15' });
        const day = (await couple.get('/schedule/day')).body;
        assert.match(day, /10:30\s?PM–1:15\s?AM \(next day\)/);
        await couple.post(`/schedule/${id}/delete`);
    });

    it('items after midnight come after the evening, on the timeline and in day-of mode (CLD-016)', async () => {
        await couple.get('/schedule');
        // Added out of order; 05:00 starts the day, 04:59 still belongs to the night before.
        const entries = [
            ['01:00', 'Shuttle home'],
            ['23:00', 'Final song'],
            ['05:00', 'Sunrise photos'],
            ['04:59', 'Lights out'],
            ['09:00', 'Bridal brunch']
        ];
        for (const [startsAt, title] of entries) await couple.post('/schedule', { starts_at: startsAt, title });
        await couple.get('/schedule'); // shows, and so clears, the last "added" message
        const expected = ['Sunrise photos', 'Bridal brunch', 'Final song', 'Shuttle home', 'Lights out'];
        for (const path of ['/schedule', '/schedule?print=1', '/schedule/day']) {
            // Day-of mode lists recent changes above the list; only the list's own order counts.
            const html = (await couple.get(path)).body;
            const page = html.slice(Math.max(0, html.indexOf('data-dayof-list')));
            const positions = expected.map((title) => page.indexOf(title));
            assert.ok(
                positions.every((at, i) => at > 0 && (i === 0 || at > positions[i - 1])),
                `${path}: ${expected.join(' < ')}`
            );
        }
        // Day-of mode's "next up" follows the same order once everything of the day is ticked off.
        const { rows: earlier } = await app.pool.query(
            `SELECT s.id FROM schedule_items s JOIN users u ON u.email = 'eva@example.com'
             JOIN wedding_members m ON m.wedding_id = s.wedding_id AND m.user_id = u.id
             WHERE s.done_at IS NULL AND s.title NOT IN ('Shuttle home', 'Lights out');`
        );
        for (const { id } of earlier) await couple.post(`/schedule/${id}/done`, { done: '1' });
        const day = (await couple.get('/schedule/day')).body;
        const shuttle = await itemId('Shuttle home');
        assert.match(day, new RegExp(`id="item-${shuttle}"[^>]*dayof__item--next[^>]*aria-current="step"`));
        for (const { id } of earlier) await couple.post(`/schedule/${id}/done`, { done: '0' });
        for (const [, title] of entries) await couple.post(`/schedule/${await itemId(title)}/delete`);
    });

    it('the end time says an earlier time means the next day, and "(next day)" stays on one line', async () => {
        const page = (await couple.get('/schedule')).body;
        assert.match(page, /id="ends_at"[^>]*aria-describedby="ends_at-hint"/);
        assert.match(page, /id="ends_at-hint">An end time earlier than the start means the next day\./);
        await couple.post('/schedule', { starts_at: '22:00', ends_at: '01:00', title: 'Night swim' });
        assert.match((await couple.get('/schedule')).body, /<span class="timeline__next-day">\(next day\)<\/span>/);
        await couple.post(`/schedule/${await itemId('Night swim')}/delete`);
    });

    it('rejects bad times and vendors from another wedding', async () => {
        await couple.get('/schedule');
        assert.equal((await couple.post('/schedule', { starts_at: '25:00', title: 'Late' })).status, 400);
        assert.equal(
            (await couple.post('/schedule', { starts_at: '18:00', ends_at: '17:00', title: 'Backwards' })).status,
            400
        );
        assert.equal((await couple.post('/schedule', { starts_at: '', title: 'No time' })).status, 400);

        const other = await registeredClient(app.baseUrl, 'Ike', 'ike@example.com');
        await other.get('/schedule');
        const forged = await other.post('/schedule', { starts_at: '12:00', title: 'Forged', vendor_id: vendorId });
        assert.equal(forged.status, 400);
        assert.equal(await itemId('Forged'), undefined);
    });

    it('edits and deletes items; deleting the vendor clears the link', async () => {
        const id = await itemId('Hair and makeup');
        await couple.get(`/schedule/${id}/edit`);
        const saved = await couple.post(`/schedule/${id}/edit`, {
            starts_at: '13:00',
            title: 'Hair & makeup',
            location: 'Bridal suite'
        });
        assert.equal(saved.location, '/schedule');
        assert.match((await couple.get('/schedule')).body, /Bridal suite/);

        await couple.get('/vendors');
        await couple.post(`/vendors/${vendorId}/delete`);
        const ceremony = await app.pool.query(`SELECT vendor_id FROM schedule_items WHERE title = 'Ceremony';`);
        assert.equal(ceremony.rows[0].vendor_id, null);

        await couple.get('/schedule');
        await couple.post(`/schedule/${id}/delete`);
        assert.equal(await itemId('Hair & makeup'), undefined);
    });

    it('has a printable version without navigation', async () => {
        const print = await couple.get('/schedule?print=1');
        assert.equal(print.status, 200);
        assert.match(print.body, /<body class="print-view print-mono"[ >]/, 'black and white by default');
        assert.match(print.body, /<html [^>]*data-mode="light"/, 'a white page, whatever the theme');
        assert.match(print.body, /href="\/schedule\?print=1&amp;color=1"/, 'a switch to colour');
        assert.doesNotMatch(print.body, /id="site-nav"/);
        assert.match(print.body, /Ceremony/);
    });

    it('offers the printable version in colour too, next to the black-and-white link', async () => {
        const page = (await couple.get('/schedule')).body;
        assert.match(page, /href="\/schedule\?print=1"[^]*?href="\/schedule\?print=1&amp;color=1"/);
        const colour = await couple.get('/schedule?print=1&color=1');
        assert.match(colour.body, /<body class="print-view"[ >]/);
        assert.match(colour.body, /href="\/schedule\?print=1"/, 'and back to black and white');
        const css = (await couple.get('/css/main.css')).body;
        assert.match(css, /\.print-view main\s*\{[^}]*page:\s*a4-sheet/, 'the printable schedule prints on A4…');
        assert.match(css, /@page a4-sheet\s*\{[^}]*size:\s*A4/);
        assert.doesNotMatch(css, /@page\s*\{[^}]*size:/, '…and other pages on the person’s own paper');
    });

    it('another wedding cannot edit or delete these items', async () => {
        const other = await registeredClient(app.baseUrl, 'Jo', 'jo@example.com');
        const id = await itemId('Ceremony');
        await other.get('/schedule');
        assert.equal((await other.get(`/schedule/${id}/edit`)).status, 404);
        assert.equal((await other.post(`/schedule/${id}/delete`)).status, 404);
    });
});
