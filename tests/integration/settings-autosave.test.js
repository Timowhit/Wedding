import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registeredClient, skipWithoutDb, startTestApp, TestClient } from '../helpers/app.js';
import { navItemsFor } from '../../src/utils/nav.js';

/** The menu form as a couple with a wedding gets it (as in nav-settings.test.js). */
const defaultForm = () => {
    const items = navItemsFor({
        hasWedding: true,
        isPlanner: false,
        isPlannerWedding: false,
        canViewInvoices: false,
        inspiration: false
    });
    const fields = {};
    const counts = {};
    for (const item of items) {
        counts[item.group] = (counts[item.group] ?? 0) + 1;
        Object.assign(fields, {
            [`label_${item.id}`]: '',
            [`group_${item.id}`]: item.group,
            [`order_${item.id}`]: String(counts[item.group]),
            [`show_${item.id}`]: 'on',
            [`key_${item.id}`]: ''
        });
    }
    Object.keys(counts).forEach((group, index) => {
        fields[`group_order_${group}`] = String(index + 1);
        fields[`group_label_${group}`] = '';
    });
    return fields;
};

/** Posts a form the way public/js/autosave.js does: asking for JSON. */
const autosave = (client, path, fields, { csrf = true } = {}) => {
    const form = csrf ? { _csrf: client.csrfToken, ...fields } : fields;
    return client.request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: new URLSearchParams(form)
    });
};

/** The opening tag of the form posting to `action`, or null. */
const formTag = (html, action) => html.match(new RegExp(`<form method="post" action="${action}"[^>]*>`))?.[0] ?? null;

/** The markup of the form posting to `action`, up to its closing tag. */
const formBody = (html, action) => {
    const start = html.indexOf(`action="${action}"`);
    return start === -1 ? null : html.slice(start, html.indexOf('</form>', start));
};

describe('settings auto-save', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    const user = async (email) =>
        (
            await app.pool.query(
                `SELECT display_name, language, reminder_frequency, notify_kinds, rsvp_email_mode, nav_prefs
                 FROM users WHERE email = $1;`,
                [email]
            )
        ).rows[0];

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    describe('which forms save themselves', () => {
        it('non-critical forms are marked to auto-save and keep a real Save button for no JavaScript', async () => {
            const page = (await ana.get('/settings')).body;
            for (const action of [
                '/settings/profile',
                '/settings/reminders',
                '/settings/notifications',
                '/settings/appearance'
            ]) {
                assert.match(formTag(page, action), /data-autosave/, action);
                const body = formBody(page, action);
                assert.match(body, /data-save-status role="status"/, `${action} announces its saves`);
                // Not `hidden` in the markup: without JavaScript it is the usual Save button.
                assert.match(body, /<button type="submit" class="btn [^"]+" data-autosave-submit>/, action);
            }
            const menu = (await ana.get('/settings/navigation')).body;
            assert.match(formTag(menu, '/settings/navigation'), /data-autosave/);
            // Removing a group (offered only for an empty one) waits for an explicit Save.
            const template = readFileSync(new URL('../../src/views/settings-navigation.ejs', import.meta.url), 'utf8');
            assert.match(template, /name="remove_group_<%= group.id %>" data-autosave-hold/);
        });

        it('critical forms (wedding details, password, invites, members, delete) keep an explicit Save', async () => {
            const page = (await ana.get('/settings')).body;
            for (const action of [
                '/settings/wedding',
                '/settings/password',
                '/settings/invites',
                '/settings/handover',
                '/settings/wedding/delete'
            ]) {
                const tag = formTag(page, action);
                assert.ok(tag, `${action} is on the page`);
                assert.doesNotMatch(tag, /data-autosave/, action);
            }
            assert.doesNotMatch(page, /action="\/settings\/members\/[^"]+"[^>]*data-autosave/);
        });

        it('a planner’s business name keeps an explicit Save; a role change asks first', async () => {
            const planner = await registeredClient(app.baseUrl, 'Pia', 'pia@example.com');
            await planner.post('/settings/become-planner');
            const page = (await planner.get('/settings')).body;
            assert.ok(formTag(page, '/settings/business'));
            assert.doesNotMatch(formTag(page, '/settings/business'), /data-autosave/);

            const guest = await registeredClient(app.baseUrl, 'Gus', 'gus@example.com');
            await ana.get('/settings');
            await ana.post('/settings/invites', { email: '', role: 'editor' });
            const link = (await ana.get('/settings')).body.match(/\/invite\/[0-9a-f-]{36}/)[0];
            await guest.get(link);
            await guest.post(`${link}/accept`);
            const owner = (await ana.get('/settings')).body;
            assert.match(owner, /action="\/settings\/members\/[^"]+\/role" class="inline-form" data-confirm="[^"]*Gus/);
        });
    });

    describe('saving with JSON', () => {
        it('profile: saves the name, and asks for a reload only when the language changes', async () => {
            await ana.get('/settings');
            const name = await autosave(ana, '/settings/profile', { display_name: 'Ana María', language: 'en' });
            assert.equal(name.status, 200);
            assert.deepEqual(JSON.parse(name.body), { saved: true, reload: false });
            assert.equal((await user('ana@example.com')).display_name, 'Ana María', 'Unicode kept');

            const language = await autosave(ana, '/settings/profile', { display_name: 'Ana María', language: 'es' });
            assert.deepEqual(JSON.parse(language.body), { saved: true, reload: true });
            assert.match((await ana.get('/settings')).body, /<html lang="es"/);
            await autosave(ana, '/settings/profile', { display_name: 'Ana María', language: 'en' });
        });

        it('profile: an empty name is refused with a message, and nothing changes', async () => {
            await ana.get('/settings');
            const empty = await autosave(ana, '/settings/profile', { display_name: '  ', language: 'en' });
            assert.equal(empty.status, 400);
            const body = JSON.parse(empty.body);
            assert.equal(body.saved, false);
            assert.ok(body.errors.length > 0 && body.errors.every((message) => typeof message === 'string'));
            assert.equal((await user('ana@example.com')).display_name, 'Ana María');
        });

        it('reminders: saves, or refuses with the reason', async () => {
            await ana.get('/settings');
            const fields = { reminder_emails: 'on', reminder_days: '14', reminder_frequency: 'weekly' };
            const saved = await autosave(ana, '/settings/reminders', { ...fields, remind_tasks: 'on' });
            assert.equal(saved.status, 200);
            assert.deepEqual(JSON.parse(saved.body), { saved: true });
            assert.equal((await user('ana@example.com')).reminder_frequency, 'weekly');

            const nothing = await autosave(ana, '/settings/reminders', { ...fields, reminder_frequency: 'daily' });
            assert.equal(nothing.status, 400);
            assert.match(JSON.parse(nothing.body).errors.join(' '), /Tick at least one kind of reminder/);
            assert.equal((await user('ana@example.com')).reminder_frequency, 'weekly', 'nothing saved');
        });

        it('notifications: saves the ticked kinds', async () => {
            await ana.get('/settings');
            const saved = await autosave(ana, '/settings/notifications', { notify_decisions: 'on' });
            assert.deepEqual(JSON.parse(saved.body), { saved: true });
            const kinds = (await user('ana@example.com')).notify_kinds;
            assert.ok(kinds.includes('decisions') && !kinds.includes('rsvps'), kinds.join());
            const daily = await autosave(ana, '/settings/notifications', { notify_rsvps: 'on', rsvp_mode: 'daily' });
            assert.deepEqual(JSON.parse(daily.body), { saved: true });
            assert.equal((await user('ana@example.com')).rsvp_email_mode, 'daily', 'how RSVP emails come (CLD-050)');
        });

        it('menu: saves, and names the field when a shortcut is taken twice', async () => {
            await ana.get('/settings/navigation');
            const saved = await autosave(ana, '/settings/navigation', { ...defaultForm(), key_budget: 'b' });
            assert.equal(saved.status, 200, saved.body);
            assert.deepEqual(JSON.parse(saved.body), { saved: true });
            assert.deepEqual(
                (await user('ana@example.com')).nav_prefs.keys,
                { budget: 'gb' },
                'one key is "g" then it'
            );

            const clash = await autosave(ana, '/settings/navigation', {
                ...defaultForm(),
                key_budget: 'x',
                key_vendors: 'x'
            });
            assert.equal(clash.status, 400);
            assert.match(JSON.parse(clash.body).errors.join(' '), /Shortcut for (Budget|Vendors)/);
            assert.deepEqual((await user('ana@example.com')).nav_prefs.keys, { budget: 'gb' }, 'nothing saved');
        });
    });

    describe('failures the page has to show', () => {
        it('without JavaScript the same forms still post, redirect and show a notice', async () => {
            await ana.get('/settings');
            const saved = await ana.post('/settings/notifications', { notify_rsvps: 'on' });
            assert.equal(saved.status, 302);
            assert.equal(saved.location, '/settings#card-notifications');
        });

        it('a signed-out session gets the sign-in redirect, never a "saved" answer', async () => {
            const stranger = new TestClient(app.baseUrl);
            await stranger.get('/login');
            const response = await autosave(stranger, '/settings/profile', { display_name: 'X', language: 'en' });
            assert.notEqual(response.status, 200);
            assert.doesNotMatch(response.body, /"saved":true/);
        });

        it('a missing CSRF token is refused and saves nothing', async () => {
            await ana.get('/settings');
            const response = await autosave(
                ana,
                '/settings/notifications',
                { notify_decisions: 'on' },
                { csrf: false }
            );
            assert.equal(response.status, 403);
            assert.ok(!(await user('ana@example.com')).notify_kinds.includes('decisions'));
        });
    });
});
