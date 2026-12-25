import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

/** Sections in page order, each with its cards in order: "wedding:details,members". */
const arrangement = (html) =>
    [...html.matchAll(/data-settings-section="([a-z]+)"|data-settings-card="([a-zA-Z]+)"/g)].reduce((list, match) => {
        if (match[1]) list.push(`${match[1]}:`);
        else list[list.length - 1] += `${list[list.length - 1].endsWith(':') ? '' : ','}${match[2]}`;
        return list;
    }, []);

/** The arrange form exactly as the page fills it. */
const formFields = (html) => {
    const fields = {};
    for (const match of html.matchAll(/name="((?:section|card)_order_[a-zA-Z]+)" value="(\d+)"/g))
        fields[match[1]] = match[2];
    for (const match of html.matchAll(
        /<select id="[^"]+" name="(card_section_[a-zA-Z]+)"[^>]*>([\s\S]*?)<\/select>/g
    )) {
        fields[match[1]] = match[2].match(/<option value="([a-z]+)" selected/)[1];
    }
    for (const match of html.matchAll(/<select id="[^"]+" name="(card_width_[a-zA-Z]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        fields[match[1]] = match[2].match(/<option value="(\d*)" selected/)[1];
    }
    return fields;
};

describe('settings: sections that fold, arranged by drag and drop or the arrange form', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    const layoutOf = async (email) =>
        (await app.pool.query('SELECT settings_layout FROM users WHERE email = $1;', [email])).rows[0].settings_layout;

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    it('settings come in folded sections, in the default order, each card and section with a labelled move handle', async () => {
        const html = (await ana.get('/settings')).body;
        assert.deepEqual(arrangement(html), [
            'wedding:details,members,invite,delete',
            'account:profile,password,becomePlanner,deleteAccount',
            'preferences:reminders,vendorTasks,appearance,menu',
            'weddings:weddings'
        ]);
        // Each section is a region named by its heading (some screen readers flatten a heading in <summary>).
        assert.match(
            html,
            /<section class="settings-section" data-settings-section="wedding" aria-labelledby="section-wedding-title">/
        );
        assert.match(html, /<h2 class="settings-section__title" id="section-wedding-title">Wedding<\/h2>/);
        // Each card has an id to come back to.
        assert.match(html, /<section class="card settings-card" id="card-profile" data-settings-card="profile"/);
        // A move is announced with the card, the section and the place; a failed save is shown too.
        assert.match(html, /data-moved="Moved \{name\} to \{section\}, place \{position\} of \{total\}\."/);
        assert.match(html, /data-moved-section="Moved the \{name\} section to place \{position\} of \{total\}\."/);
        assert.match(html, /<p class="notice" data-layout-failed hidden>The arrangement could not be saved\./);
        assert.match(html, /<details class="settings-section__fold">/, 'folded');
        assert.doesNotMatch(html, /<details class="settings-section__fold" open>/);
        assert.match(
            html,
            /<button type="button" class="drag-handle drag-handle--any"[^>]* aria-label="Move Wedding details"[^>]* hidden/
        );
        assert.match(
            html,
            /<button type="button" class="drag-handle drag-handle--vertical"[^>]* aria-label="Move the Wedding section"[^>]* hidden/
        );
        assert.match(html, /<form method="post" action="\/settings\/layout"/);
        assert.match(html, /<label[^>]* for="layout-card-section-profile"/);
        assert.match(html, /<label[^>]* for="layout-section-order-account"/);
    });

    it('the arrange form moves sections and cards, and every visit keeps the arrangement', async () => {
        const fields = formFields((await ana.get('/settings')).body);
        const saved = await ana.post('/settings/layout', {
            ...fields,
            section_order_preferences: '0',
            card_section_profile: 'preferences',
            card_order_profile: '0'
        });
        assert.equal(saved.status, 302);
        assert.equal(saved.location, '/settings');
        const html = (await ana.get('/settings')).body;
        assert.deepEqual(arrangement(html).slice(0, 2), [
            'preferences:profile,reminders,vendorTasks,appearance,menu',
            'wedding:details,members,invite,delete'
        ]);
        assert.deepEqual((await layoutOf('ana@example.com')).sections[0], 'preferences');
    });

    it('one Emails card holds both email forms, and an arrangement saved with the old notifications card still works (REQ-092)', async () => {
        const bea = await registeredClient(app.baseUrl, 'Bea', 'bea@example.com');
        await app.pool.query('UPDATE users SET settings_layout = $1 WHERE email = $2;', [
            JSON.stringify({
                cards: { preferences: ['notifications', 'appearance', 'reminders'] },
                widths: { notifications: 12, reminders: 6 }
            }),
            'bea@example.com'
        ]);
        const html = (await bea.get('/settings')).body;
        assert.deepEqual(arrangement(html)[2], 'preferences:appearance,reminders,vendorTasks,menu');
        assert.doesNotMatch(html, /id="card-notifications"/);
        const card = html.slice(html.indexOf('id="card-reminders"'), html.indexOf('id="card-vendorTasks"'));
        assert.match(card, /<h3 class="card-title" id="emails-heading">Emails<\/h3>/);
        assert.match(card, /id="reminders-heading">Reminder emails</);
        assert.match(card, /id="notifications-heading">Email notifications</);
        assert.match(card, /action="\/settings\/reminders"/);
        assert.match(card, /action="\/settings\/notifications"/);
        assert.match(card, /data-width="6"/);
    });

    it('the page script saves the same way and gets JSON back', async () => {
        const fields = formFields((await ana.get('/settings')).body);
        const response = await ana.request('/settings/layout', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
            body: new URLSearchParams({ _csrf: ana.csrfToken, ...fields, card_order_password: '0' })
        });
        assert.equal(response.status, 200);
        assert.deepEqual(JSON.parse(response.body), { saved: true });
    });

    it('a mistake shows the arrange form open again with what was typed, and saves nothing', async () => {
        const before = await layoutOf('ana@example.com');
        const fields = formFields((await ana.get('/settings')).body);
        const response = await ana.post('/settings/layout', { ...fields, card_order_members: 'top' });
        assert.equal(response.status, 400);
        assert.match(response.body, /<details class="disclosure settings-arrange" id="arrange" open>/);
        assert.match(response.body, /name="card_order_members" value="top"[^>]*aria-invalid="true"/);
        assert.deepEqual(await layoutOf('ana@example.com'), before);
    });

    it('a mistake in a setting opens the section that holds it', async () => {
        const response = await ana.post('/settings/profile', { display_name: '', language: 'en' });
        assert.equal(response.status, 400);
        // Profile sits in Preferences in this person's arrangement (moved in an earlier test).
        assert.match(
            response.body,
            /data-settings-section="preferences"[^>]*>\s*<%?[\s\S]*?<details class="settings-section__fold" open>/
        );
        assert.equal((response.body.match(/<details class="settings-section__fold" open>/g) ?? []).length, 1);
    });

    it('after a card is saved the page comes back at that card, its section open (without JavaScript too)', async () => {
        await ana.get('/settings');
        const saved = await ana.post('/settings/profile', { display_name: 'Ana', language: 'en' });
        assert.equal(saved.location, '/settings#card-profile');
        const page = (await ana.get('/settings')).body;
        assert.match(
            page,
            /data-settings-section="preferences"[^>]*>\s*<%?[\s\S]*?<details class="settings-section__fold" open>/
        );
        assert.equal((page.match(/<details class="settings-section__fold" open>/g) ?? []).length, 1);
        // Only once: the next visit starts folded again.
        assert.doesNotMatch((await ana.get('/settings')).body, /<details class="settings-section__fold" open>/);
    });

    it('each card spans its default width on a 12-column grid, with a labelled resize grip and a width choice', async () => {
        const html = (await ana.get('/settings')).body;
        assert.match(html, /data-settings-card="details" data-width="4"/);
        assert.match(html, /data-settings-card="members" data-width="12"/);
        assert.match(
            html,
            /<span class="resize-handle" role="slider" tabindex="0" data-resize-handle aria-label="Width of Wedding details"[^>]* aria-valuemin="3" aria-valuemax="12" aria-valuenow="4" aria-valuetext="4 of 12 columns" hidden>/
        );
        assert.match(html, /<label for="layout-card-width-profile">Width of /);
        assert.match(html, /<option value="" selected>Its usual width<\/option>/);
        assert.match(html, /data-width-text="\{n\} of 12 columns"/);
    });

    it('a resized card keeps its width on every visit, wherever it moves, and the usual width puts it back', async () => {
        const fields = formFields((await ana.get('/settings')).body);
        const saved = await ana.request('/settings/layout', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
            body: new URLSearchParams({
                _csrf: ana.csrfToken,
                ...fields,
                card_width_details: '7',
                card_width_members: '5'
            })
        });
        assert.equal(saved.status, 200);
        assert.deepEqual((await layoutOf('ana@example.com')).widths, { details: 7, members: 5 });
        let html = (await ana.get('/settings')).body;
        assert.match(html, /data-settings-card="details" data-width="7"/);
        assert.match(html, /aria-valuenow="7" aria-valuetext="7 of 12 columns"/);
        assert.match(html, /name="card_width_details"[^>]*>[\s\S]*?<option value="7" selected>/);

        const moved = await ana.post('/settings/layout', {
            ...formFields(html),
            card_section_details: 'account',
            card_width_members: ''
        });
        assert.equal(moved.status, 302);
        html = (await ana.get('/settings')).body;
        assert.match(html, /data-settings-card="details" data-width="7"/);
        assert.match(html, /data-settings-card="members" data-width="12"/);
        assert.deepEqual((await layoutOf('ana@example.com')).widths, { details: 7 });
    });

    it('a width out of range is refused with the arrange form open, and saves nothing', async () => {
        const before = await layoutOf('ana@example.com');
        const fields = formFields((await ana.get('/settings')).body);
        const response = await ana.post('/settings/layout', { ...fields, card_width_profile: '2' });
        assert.equal(response.status, 400);
        assert.match(response.body, /<details class="disclosure settings-arrange" id="arrange" open>/);
        assert.match(response.body, /Choose a width from 3 to 12 columns\./);
        assert.match(response.body, /name="card_width_profile"[^>]*aria-invalid="true"/);
        assert.deepEqual(await layoutOf('ana@example.com'), before);
    });

    it("one person's widths never change another person's page", async () => {
        const ben = await registeredClient(app.baseUrl, 'Ben', 'ben@example.com');
        assert.match((await ben.get('/settings')).body, /data-settings-card="details" data-width="4"/);
        assert.equal((await layoutOf('ben@example.com')).widths, undefined);
    });

    it('the arrangement can be put back as it started', async () => {
        const reset = await ana.post('/settings/layout/reset', {});
        assert.equal(reset.location, '/settings');
        assert.deepEqual(await layoutOf('ana@example.com'), {});
        assert.equal(arrangement((await ana.get('/settings')).body)[0], 'wedding:details,members,invite,delete');
    });
});
