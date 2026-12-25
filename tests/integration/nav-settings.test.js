import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { navItemsFor } from '../../src/utils/nav.js';

/** The menu form as a couple with a wedding gets it, every page shown in its default place. */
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
    fields.shortcuts = 'on';
    fields.shortcuts_on_form = '1';
    return fields;
};

/** The header's shortcuts (two keys → address), or null when it lists none. */
const shortcutsOf = (html) => {
    const found = /data-nav-shortcuts="([^"]*)"/.exec(html);
    return found ? JSON.parse(found[1].replaceAll('&#34;', '"').replaceAll('&amp;', '&')) : null;
};

/** The links of one menu group, in order, from a page's header. */
const groupLinks = (html, groupName) => {
    // The summary carries the group's icon, then its name (alone in the minimized rail's tooltip).
    const start = html.indexOf(`<span class="nav-group__name">${groupName}</span></summary>`);
    if (start === -1) return null;
    const end = html.indexOf('</ul>', start);
    return [...html.slice(start, end).matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
};

describe('menu settings: hide, rename, move, pin and shortcuts', { skip: skipWithoutDb }, () => {
    let app;
    let couple;
    const prefsOf = async (email) =>
        (await app.pool.query('SELECT nav_prefs FROM users WHERE email = $1;', [email])).rows[0].nav_prefs;

    before(async () => {
        app = await startTestApp();
        couple = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    it('Settings links to the menu page, which lists each page with labelled controls', async () => {
        assert.match((await couple.get('/settings')).body, /href="\/settings\/navigation"/);
        const page = await couple.get('/settings/navigation');
        assert.equal(page.status, 200);
        assert.match(page.body, /<form method="post" action="\/settings\/navigation"/);
        for (const field of ['label', 'group', 'order', 'show', 'pin', 'key']) {
            assert.match(page.body, new RegExp(`<label[^>]* for="nav-${field}-checklist"`));
            assert.match(page.body, new RegExp(`id="nav-${field}-checklist" name="${field}_checklist"`));
        }
        assert.match(page.body, /id="nav-group-label-money" name="group_label_money"/);
        assert.doesNotMatch(page.body, /name="label_leads"/, 'a couple is not offered planner pages');
    });

    it('each page row names its columns, for the stacked layout on phones (QA-014)', async () => {
        const page = (await couple.get('/settings/navigation')).body;
        const rows = page.match(/<th scope="row">/g).length;
        const names = [...page.matchAll(/<span class="nav-settings__cell-label" aria-hidden="true">([^<]+)<\/span>/g)];
        assert.equal(names.length, rows * 6, 'six column names per page row');
        assert.deepEqual(
            names.slice(0, 6).map((match) => match[1]),
            ['Name', 'Group', 'Position', 'Show', 'Pin', 'Shortcut']
        );
    });

    it('marks the shortcut controls keyboard-only, so touch screens hide them but still post them', async () => {
        const page = (await couple.get('/settings/navigation')).body;
        assert.match(page, /<th scope="col" class="keyboard-only">Shortcut<\/th>/);
        assert.match(page, /<td class="keyboard-only">\s*<label class="visually-hidden" for="nav-key-checklist">/);
        assert.match(
            page,
            /<div class="nav-settings__remove keyboard-only">\s*<input type="hidden" name="shortcuts_on_form"/
        );
        assert.match(page, /<p class="field-hint keyboard-only" id="nav-shortcut-hint">/);
    });

    it('saved choices change the menu on every page', async () => {
        const saved = await couple.post('/settings/navigation', {
            ...defaultForm(),
            label_checklist: 'To do',
            show_gifts: null,
            pin_budget: 'on',
            key_checklist: 'C',
            group_vendors: 'planning',
            order_vendors: '0',
            group_label_planning: 'Plan'
        });
        assert.equal(saved.status, 302);
        assert.equal(saved.location, '/settings/navigation');
        const prefs = await prefsOf('ana@example.com');
        assert.deepEqual(prefs.hidden, ['gifts']);
        assert.deepEqual(prefs.keys, { checklist: 'gc' }, 'one key is "g" then that key');

        const html = (await couple.get('/guests')).body;
        assert.ok(
            html.indexOf('nav-group__name">Pinned<') < html.indexOf('nav-group__name">Plan<'),
            'pinned comes first'
        );
        assert.deepEqual(groupLinks(html, 'Pinned'), ['/budget']);
        assert.deepEqual(groupLinks(html, 'Plan').slice(0, 2), ['/vendors', '/']);
        assert.deepEqual(groupLinks(html, 'Money'), null, 'money is empty once budget is pinned and vendors moved');
        assert.match(html, /<a href="\/checklist"[^>]*>To do<\/a>/);
        assert.equal(shortcutsOf(html).gc, '/checklist');
        assert.doesNotMatch(html, /href="\/gifts"/);
        assert.match((await couple.get('/gifts')).body, /href="\/gifts" aria-current="page"/, 'shown while on it');

        const form = (await couple.get('/settings/navigation')).body;
        assert.match(form, /name="label_checklist" value="To do"/);
        assert.match(form, /id="nav-show-gifts" name="show_gifts"(?![^>]*checked)/);
    });

    it('a page hidden from the menu keeps its shortcut', async () => {
        const saved = await couple.post('/settings/navigation', {
            ...defaultForm(),
            show_gifts: null,
            key_gifts: 'F',
            key_guests: 'l'
        });
        assert.equal(saved.status, 302);
        const html = (await couple.get('/budget')).body;
        assert.doesNotMatch(html, /href="\/gifts"/, 'not in the menu');
        const shortcuts = shortcutsOf(html);
        assert.equal(shortcuts.gl, '/guests');
        assert.equal(shortcuts.gf, '/gifts');
        assert.match(html, /<script src="\/js\/nav-shortcuts\.js\?v=[0-9a-f]+" defer><\/script>/);
    });

    it('every page has a default shortcut, shown on the form; own keys win; all can be turned off', async () => {
        const reset = await couple.post('/settings/navigation/reset', {});
        assert.equal(reset.status, 302);
        const defaults = shortcutsOf((await couple.get('/budget')).body);
        assert.equal(defaults.p1, '/', 'Planning, first page');
        assert.equal(defaults.m1, '/budget', 'Money, first page');
        assert.equal(defaults.g1, '/guests', 'Guests & venue');
        assert.equal(defaults.e1, '/schedule', 'Event day');
        const form = (await couple.get('/settings/navigation')).body;
        assert.match(form, /name="key_budget" value=""[^>]*placeholder="M1"/);
        assert.match(form, /id="nav-shortcuts" name="shortcuts"[^>]*checked/);

        await couple.post('/settings/navigation', { ...defaultForm(), key_budget: 'a b' });
        const ownPage = (await couple.get('/')).body;
        const own = shortcutsOf(ownPage);
        assert.equal(own.ab, '/budget');
        // Screen readers hear each link's keys, as ARIA has no way to write a two-key sequence (CLD-038).
        assert.match(
            ownPage,
            /<a href="\/budget"[^>]* aria-describedby="nav-keys-budget">[^<]+<\/a><span class="visually-hidden" id="nav-keys-budget">Shortcut: A then B<\/span>/
        );
        assert.match(ownPage, /id="nav-keys-vendors">Shortcut: M then 2</);
        assert.equal(own.m1, undefined, 'the page answers to its own keys only');
        assert.equal(own.m2, '/vendors');

        await couple.post('/settings/navigation', { ...defaultForm(), shortcuts: null });
        const offPage = (await couple.get('/')).body;
        assert.equal(shortcutsOf(offPage), null, 'off: no shortcuts at all');
        assert.doesNotMatch(offPage, /nav-keys-|aria-describedby="nav-keys/, 'and nothing announced');
        assert.doesNotMatch(
            (await couple.get('/settings/navigation')).body,
            /id="nav-shortcuts" name="shortcuts"[^>]*checked/
        );
        await couple.post('/settings/navigation/reset', {});
    });

    it('a mistake shows the form again with what was typed, and saves nothing', async () => {
        const before = await prefsOf('ana@example.com');
        const response = await couple.post('/settings/navigation', {
            ...defaultForm(),
            key_budget: 'x',
            key_vendors: 'x',
            label_guests: 'People'
        });
        assert.equal(response.status, 400);
        assert.match(response.body, /name="label_guests" value="People"/);
        assert.match(response.body, /id="nav-key-vendors" name="key_vendors"[^>]*aria-invalid="true"/);
        assert.deepEqual(await prefsOf('ana@example.com'), before);
    });

    it('after a refused save, a moved page shows under the group its select names (CLD-038)', async () => {
        const response = await couple.post('/settings/navigation', {
            ...defaultForm(),
            group_budget: 'planning',
            key_budget: 'x',
            key_vendors: 'x'
        });
        assert.equal(response.status, 400);
        // Each group's fieldset, with the rows it lists.
        const sectionOf = (id) => {
            const start = response.body.indexOf(`id="nav-group-${id}"`);
            const end = response.body.indexOf('</fieldset>\n            </fieldset>', start);
            return response.body.slice(start, end === -1 ? undefined : end);
        };
        const rowsIn = (id) => [...sectionOf(id).matchAll(/<select id="nav-group-([a-z0-9-]+)"/g)].map((m) => m[1]);
        assert.ok(rowsIn('planning').includes('budget'), 'Budget is listed under Planning');
        assert.ok(!rowsIn('money').includes('budget'), 'and no longer under Money');
        assert.ok(rowsIn('money').includes('vendors'));
    });

    it('a shared shortcut names the page that has it, and a hidden page cannot be pinned (CLD-038)', async () => {
        const before = await prefsOf('ana@example.com');
        const response = await couple.post('/settings/navigation', {
            ...defaultForm(),
            key_budget: 'qq',
            key_vendors: 'qq',
            show_guests: undefined,
            pin_guests: 'on'
        });
        assert.equal(response.status, 400);
        assert.match(response.body, /The page “Budget” already uses this shortcut\./);
        assert.match(response.body, /A hidden page can’t be pinned: show it or unpin it\./);
        assert.deepEqual(await prefsOf('ana@example.com'), before);
    });

    it('the menu can be put back as it started', async () => {
        const reset = await couple.post('/settings/navigation/reset', {});
        assert.equal(reset.location, '/settings/navigation');
        assert.deepEqual(await prefsOf('ana@example.com'), {});
        const html = (await couple.get('/guests')).body;
        assert.equal(groupLinks(html, 'Pinned'), null);
        assert.deepEqual(groupLinks(html, 'Money'), ['/budget', '/vendors']);
    });

    it('in a wedding where the person is a vendor there is nothing to arrange, and nothing is offered', async () => {
        const flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        const { rows } = await app.pool.query(
            `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
        );
        const weddingId = rows[0].wedding_id;
        const vendor = await app.pool.query(
            `INSERT INTO vendors (wedding_id, name, category, status) VALUES ($1, 'Bloom', 'Florist', 'Booked') RETURNING id;`,
            [weddingId]
        );
        await app.pool.query(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id)
             SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'flo@example.com';`,
            [weddingId, vendor.rows[0].id]
        );
        await flo.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        // Shortcuts saved for the person's own menu do nothing in a vendor's fixed one.
        await app.pool.query(
            `UPDATE users SET nav_prefs = '{"keys": {"budget": "b", "schedule": "s"}}' WHERE email = 'flo@example.com';`
        );
        assert.doesNotMatch((await flo.get('/')).body, /data-nav-shortcuts/);

        const page = await flo.get('/settings/navigation');
        assert.equal(page.status, 200);
        assert.doesNotMatch(page.body, /name="label_budget"|name="label_guests"/);
        assert.doesNotMatch(page.body, /action="\/settings\/navigation"/);
        assert.match(page.body, /Nothing to arrange here/);
        assert.doesNotMatch((await flo.get('/settings')).body, /href="\/settings\/navigation"/);
    });

    describe('menu settings: groups of your own, and removing empty groups', () => {
        let ana;
        const prefsOf = async () =>
            (await app.pool.query(`SELECT nav_prefs FROM users WHERE email = 'bea@example.com';`)).rows[0].nav_prefs;

        before(async () => {
            ana = await registeredClient(app.baseUrl, 'Bea', 'bea@example.com');
        });

        it('a group can be added by name, and shows on the form, empty, with a remove choice', async () => {
            const page = (await ana.get('/settings/navigation')).body;
            // The add button posts the menu form to the groups route, so the menu's changes come along.
            assert.match(
                page,
                /<button type="submit" form="nav-menu-form" formaction="\/settings\/navigation\/groups"/
            );
            assert.match(page, /id="nav-new-group" name="label" form="nav-menu-form"/);
            assert.match(page, /<label for="nav-new-group">/);

            const added = await ana.post('/settings/navigation/groups', { label: 'Suppliers' });
            assert.equal(added.status, 302);
            assert.equal(added.location, '/settings/navigation#nav-group-c1');
            const prefs = await prefsOf();
            assert.deepEqual(prefs.custom, ['c1']);

            const form = (await ana.get('/settings/navigation')).body;
            assert.match(
                form,
                /<fieldset class="card nav-settings__group" id="nav-group-c1">\s*<legend class="card-title">Suppliers<\/legend>/
            );
            assert.match(form, /<option value="c1"\s*>Suppliers<\/option>/);
            assert.match(form, /id="nav-remove-c1" name="remove_group_c1"/);
            // A built-in group with pages offers it too: moving them out and removing it is one save.
            assert.match(form, /name="remove_group_planning"/);
        });

        it('a nameless group is refused with the form shown again', async () => {
            const response = await ana.post('/settings/navigation/groups', { label: ' ' });
            assert.equal(response.status, 400);
            assert.match(response.body, /id="nav-new-group" name="label"[^>]*aria-invalid="true"/);
            assert.deepEqual((await prefsOf()).custom, ['c1']);
        });

        it('pages moved into it show under its name; emptied, both it and a built-in group can be removed', async () => {
            await ana.post('/settings/navigation', {
                ...defaultForm(),
                group_label_c1: 'Suppliers',
                group_order_c1: '9',
                group_budget: 'c1',
                group_vendors: 'c1'
            });
            let html = (await ana.get('/guests')).body;
            assert.deepEqual(groupLinks(html, 'Suppliers'), ['/budget', '/vendors']);
            const form = (await ana.get('/settings/navigation')).body;
            assert.match(form, /name="remove_group_money"/, 'money is empty now');
            assert.match(form, /name="remove_group_c1"/, 'its pages can be moved out in the same save');

            const saved = await ana.post('/settings/navigation', {
                ...defaultForm(),
                group_label_c1: 'Suppliers',
                group_order_c1: '9',
                group_budget: 'planning',
                group_vendors: 'planning',
                remove_group_money: 'on',
                remove_group_c1: 'on'
            });
            assert.equal(saved.status, 302);
            const prefs = await prefsOf();
            assert.deepEqual(prefs.custom, []);
            assert.deepEqual(prefs.removed, ['money']);
            html = (await ana.get('/guests')).body;
            assert.equal(groupLinks(html, 'Suppliers'), null);
            const after = (await ana.get('/settings/navigation')).body;
            assert.doesNotMatch(after, /name="group_label_money"|name="group_label_c1"/);

            // A removed built-in group can be brought back from the add form, keeping other choices.
            assert.match(
                after,
                /<button type="submit" form="nav-menu-form" formaction="\/settings\/navigation\/groups" name="restore" value="money"[^>]*>Bring back Money<\/button>/
            );
            const restored = await ana.post('/settings/navigation/groups', { restore: 'money' });
            assert.equal(restored.location, '/settings/navigation#nav-group-money');
            assert.deepEqual((await prefsOf()).removed, []);
            assert.match((await ana.get('/settings/navigation')).body, /name="group_label_money"/);
        });

        it('a group that still has pages is not removed, and the form says why', async () => {
            const before = await prefsOf();
            const response = await ana.post('/settings/navigation', {
                ...defaultForm(),
                group_budget: 'planning',
                group_vendors: 'planning',
                remove_group_guests: 'on'
            });
            assert.equal(response.status, 400);
            assert.match(response.body, /Move its pages to another group first/);
            // The summary names the group, not the tick ("Remove this group for Guests").
            assert.match(response.body, /<li>Guests &amp; venue: Move its pages to another group first\.<\/li>/);
            assert.doesNotMatch(response.body, /Remove this group for/);
            // The tick stays ticked, so fixing the pages and saving again finishes the job.
            assert.match(response.body, /id="nav-remove-guests" name="remove_group_guests" data-autosave-hold checked/);
            assert.deepEqual(await prefsOf(), before);
        });

        it('the "move its pages" mistake shows together with other mistakes, not after them', async () => {
            const response = await ana.post('/settings/navigation', {
                ...defaultForm(),
                group_order_planning: 'first',
                remove_group_guests: 'on'
            });
            assert.equal(response.status, 400);
            assert.match(response.body, /Move its pages to another group first/);
            assert.match(response.body, /id="nav-group-order-planning"[^>]*aria-invalid="true"/);
        });

        it('adding a group saves the menu changes made beside it, and a refused menu adds nothing', async () => {
            const added = await ana.post('/settings/navigation/groups', {
                ...defaultForm(),
                label_guests: 'People',
                label: 'Extras'
            });
            assert.equal(added.status, 302);
            const prefs = await prefsOf();
            assert.equal(prefs.labels.guests, 'People', 'the rename made before adding was kept');
            assert.equal(Object.values(prefs.groupLabels).includes('Extras'), true);

            const extras = prefs.custom[0];
            const refused = await ana.post('/settings/navigation/groups', {
                ...defaultForm(),
                [`group_label_${extras}`]: 'Extras',
                [`group_order_${extras}`]: '9',
                group_order_planning: 'first',
                label: 'More'
            });
            assert.equal(refused.status, 400);
            assert.match(refused.body, /id="nav-group-order-planning"[^>]*aria-invalid="true"/);
            assert.match(refused.body, /id="nav-new-group" name="label" form="nav-menu-form" value="More"/);
            assert.equal(Object.values((await prefsOf()).groupLabels).includes('More'), false);
        });

        it('a removed group’s id is not given to the next new group, so an old page can’t rename it', async () => {
            const start = await prefsOf();
            const [extras] = start.custom;
            const extrasFields = { [`group_label_${extras}`]: 'Extras', [`group_order_${extras}`]: '9' };
            await ana.post('/settings/navigation', {
                ...defaultForm(),
                ...extrasFields,
                [`remove_group_${extras}`]: 'on'
            });
            assert.equal((await prefsOf()).custom.includes(extras), false);
            await ana.post('/settings/navigation/groups', { label: 'Newer' });
            const after = await prefsOf();
            assert.equal(after.custom.length, 1);
            assert.notEqual(after.custom[0], extras);
            // A tab still open from before posts a name for the old id: the newer group keeps its name.
            await ana.post('/settings/navigation', {
                ...defaultForm(),
                [`group_label_${extras}`]: 'Stale',
                [`group_label_${after.custom[0]}`]: 'Newer',
                [`group_order_${after.custom[0]}`]: '9'
            });
            assert.equal((await prefsOf()).groupLabels[after.custom[0]], 'Newer');
        });
    });
});
