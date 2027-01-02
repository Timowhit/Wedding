import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

/** Routes a vendor may use: everything else that loads a wedding must refuse them. */
const VENDOR_ROUTES = new Set([
    'GET /',
    'GET /schedule',
    'GET /schedule/day',
    'POST /schedule/:id/confirm',
    'GET /layout',
    'GET /appointments',
    'GET /appointments/:id/calendar.ics',
    'GET /vendors/:id',
    'GET /files/:id',
    'POST /files',
    'POST /vendors/:id/proposals',
    'POST /settings/leave'
]);

describe('vendor role: a vendor sees only what they need for the day', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let flo;
    let weddingId;
    let bloom;
    let band;
    let bloomFile;
    let bandFile;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        flo = await registeredClient(app.baseUrl, 'Flo', 'flo@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        await q(`UPDATE weddings SET name = 'Ana & Luis', wedding_date = '2027-06-12' WHERE id = $1;`, [weddingId]);
        bloom = (
            await one(
                `INSERT INTO vendors (wedding_id, name, category, status, contract_total, contract_includes, phone)
                 VALUES ($1, 'Bloom', 'Florist', 'Booked', 2400, 'Arch and bouquets', '555-0101') RETURNING id;`,
                [weddingId]
            )
        ).id;
        band = (
            await one(
                `INSERT INTO vendors (wedding_id, name, category, status, contract_total, phone)
                 VALUES ($1, 'The Tides', 'DJ / Band', 'Booked', 3100, '555-0202') RETURNING id;`,
                [weddingId]
            )
        ).id;
        await q(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, label, amount, due_date) VALUES ($1, $2, 'Deposit', 600, '2027-01-10'), ($1, $3, 'Band deposit', 900, '2027-01-11');
             INSERT INTO guests (wedding_id, name) VALUES ($1, 'Secret Guest');
             INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, 'Private task', '2027-01-12');
             INSERT INTO schedule_items (wedding_id, starts_at, title, vendor_id, contact, notes) VALUES
               ($1, '14:00', 'Flowers set up', $2, '555-1111', 'Use the side door'),
               ($1, '19:00', 'Band soundcheck', $3, '555-2222', 'Band only notes');
             INSERT INTO appointments (wedding_id, title, starts_on, vendor_id) VALUES ($1, 'Flower walkthrough', '2027-05-01', $2);
             INSERT INTO appointments (wedding_id, title, starts_on) VALUES ($1, 'Cake tasting', '2027-05-02');`
                .replaceAll('$1', `'${weddingId}'`)
                .replaceAll('$2', `'${bloom}'`)
                .replaceAll('$3', `'${band}'`)
        );
        const file = (vendorId, name) =>
            one(
                `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data)
                 VALUES ($1, $2, 'contract', $3, 'application/pdf', 4, '\\x25504446') RETURNING id;`,
                [weddingId, vendorId, name]
            );
        bloomFile = (await file(bloom, 'bloom.pdf')).id;
        bandFile = (await file(band, 'band.pdf')).id;
    });
    after(() => app?.close());

    it('the owner invites a vendor from their page; accepting links the account to that vendor', async () => {
        await ana.get(`/vendors/${bloom}`);
        const invited = await ana.post(`/vendors/${bloom}/invite`, { email: 'flo@example.com' });
        assert.equal(invited.status, 302);
        const invite = await one(
            `SELECT token, role, vendor_id FROM wedding_invites WHERE invited_email = 'flo@example.com';`
        );
        assert.equal(invite.role, 'vendor');
        assert.equal(invite.vendor_id, bloom);

        await flo.get(`/invite/${invite.token}`);
        await flo.post(`/invite/${invite.token}/accept`);
        const member = await one(
            `SELECT wm.role, wm.vendor_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'flo@example.com' AND wm.wedding_id = $1;`,
            [weddingId]
        );
        assert.deepEqual(member, { role: 'vendor', vendor_id: bloom });
        await flo.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });

    it('a vendor invite needs an email and only the owner can make one', async () => {
        await ana.get(`/vendors/${bloom}`);
        assert.equal((await ana.post(`/vendors/${bloom}/invite`, { email: '' })).status, 400);
        await flo.get('/');
        assert.equal((await flo.post(`/vendors/${bloom}/invite`, { email: 'x@example.com' })).status, 404);
    });

    it('a vendor invite is refused for someone already in the wedding', async () => {
        await registeredClient(app.baseUrl, 'Ed', 'ed@example.com');
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = 'ed@example.com';`,
            [weddingId]
        );
        await ana.get(`/vendors/${band}`);
        const refused = await ana.post(`/vendors/${band}/invite`, { email: 'ed@example.com' });
        assert.equal(refused.status, 400);
        assert.match(refused.body, /already part of this wedding/);
        assert.equal(
            (await one(`SELECT COUNT(*)::int AS n FROM wedding_invites WHERE invited_email = 'ed@example.com';`)).n,
            0
        );
    });

    it('a vendor is not counted as a partner who plans', async () => {
        const { countMembers } = await import('../../src/models/weddings.js');
        const planners = (
            await one(`SELECT COUNT(*)::int AS n FROM wedding_members WHERE wedding_id = $1 AND role <> 'vendor';`, [
                weddingId
            ])
        ).n;
        assert.equal(await countMembers(weddingId), planners);
    });

    it('switching into a wedding where you are a vendor lands on its home, not a refused page', async () => {
        const own = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'flo@example.com' AND wm.role = 'owner';`
            )
        ).wedding_id;
        await flo.post('/wedding/switch', { wedding_id: own, return_to: '/' });
        await flo.get('/guests');
        const switched = await flo.post('/wedding/switch', { wedding_id: weddingId, return_to: '/guests' });
        assert.equal(switched.location, '/');
    });

    it('a planner keeps the planner menu while working as a vendor', async () => {
        await q(`UPDATE users SET account_type = 'planner' WHERE email = 'flo@example.com';`);
        const home = await flo.get('/');
        assert.match(home.body, /href="\/planner"/);
        assert.doesNotMatch(home.body, /href="\/(guests|budget)"/);
        await q(`UPDATE users SET account_type = 'couple' WHERE email = 'flo@example.com';`);
    });

    it('home shows the wedding and the vendor’s own page, nothing about guests, money or tasks', async () => {
        const home = await flo.get('/');
        assert.equal(home.status, 200);
        const text = textOf(home.body);
        assert.match(text, /Ana & Luis/);
        assert.match(home.body, new RegExp(`href="/vendors/${bloom}"`));
        assert.doesNotMatch(text, /Secret Guest|Private task|days to go.*budget/i);
        assert.doesNotMatch(home.body, /href="\/(guests|budget|checklist|decisions|seating)"/, 'not in the menu');
        assert.match(home.body, /href="\/schedule"/);
        assert.doesNotMatch(home.body, /task-badge/, 'no checklist badge');
    });

    it('their own vendor page: contract, payments and files; never another vendor’s', async () => {
        await q(`UPDATE vendor_payments SET note = 'Negotiate them down to 500' WHERE vendor_id = $1;`, [bloom]);
        const own = await flo.get(`/vendors/${bloom}`);
        assert.doesNotMatch(own.body, /Negotiate them down/, 'the couple’s own payment notes stay private');
        assert.equal(own.status, 200);
        const text = textOf(own.body);
        assert.match(text, /Arch and bouquets/);
        assert.match(text, /Deposit/);
        assert.match(own.body, new RegExp(`href="/files/${bloomFile}"`));
        assert.doesNotMatch(text, /Band deposit|The Tides/);
        assert.doesNotMatch(
            own.body,
            /action="\/vendors\/[^"]+\/(edit|contract|payments|status|delete|availability|rating)"/
        );
        assert.equal((await flo.get(`/vendors/${band}`)).status, 404);
        assert.equal((await flo.get(`/files/${bloomFile}`)).status, 200);
        assert.equal((await flo.get(`/files/${bandFile}`)).status, 404);
    });

    it('can add a proposal and upload a file for themselves only', async () => {
        await flo.get(`/vendors/${bloom}`);
        const added = await flo.post(`/vendors/${bloom}/proposals`, { title: 'Extra garlands', amount: '300' });
        assert.equal(added.location, `/vendors/${bloom}`);
        assert.equal((await flo.post(`/vendors/${band}/proposals`, { title: 'Sneaky' })).status, 404);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM vendor_proposals WHERE title = 'Sneaky';`)).n, 0);

        const form = new FormData();
        form.append('_csrf', flo.csrfToken);
        form.append('kind', 'other');
        form.append('note', '');
        form.append('vendor_id', band); // forged: the upload still goes to their own vendor
        form.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'quote.pdf');
        const uploaded = await flo.request('/files', { method: 'POST', body: form });
        assert.equal(uploaded.status, 302);
        assert.equal(uploaded.location, `/vendors/${bloom}`);
        const row = await one(`SELECT vendor_id FROM wedding_files WHERE name = 'quote.pdf';`);
        assert.equal(row.vendor_id, bloom);
    });

    it('a vendor can upload at most 50 MB to the wedding; the planner’s files on their page do not count (CLD-008)', async () => {
        const users = Object.fromEntries(
            (await q(`SELECT id, email FROM users WHERE email IN ('ana@example.com', 'flo@example.com');`)).rows.map(
                (u) => [u.email, u.id]
            )
        );
        const filler = (by, size) =>
            q(
                `INSERT INTO wedding_files (wedding_id, vendor_id, uploaded_by, kind, name, content_type, size, data)
                 VALUES ($1, $2, $3, 'other', 'filler', 'application/pdf', $4, '\\x00');`,
                [weddingId, bloom, by, size]
            );
        const send = async (name) => {
            await flo.get(`/vendors/${bloom}`);
            const form = new FormData();
            form.append('_csrf', flo.csrfToken);
            form.append('kind', 'other');
            form.append('note', '');
            form.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), name);
            return flo.request('/files', { method: 'POST', body: form });
        };
        const MB = 1024 * 1024;
        try {
            await filler(users['ana@example.com'], 50 * MB);
            assert.equal((await send('allowed.pdf')).status, 302, 'the planner’s 50 MB is not the vendor’s');

            await filler(users['flo@example.com'], 50 * MB - 10);
            const refused = await send('over.pdf');
            assert.equal(refused.status, 400);
            assert.match(refused.body, /50 MB/);
            assert.equal((await one(`SELECT COUNT(*)::int AS n FROM wedding_files WHERE name = 'over.pdf';`)).n, 0);

            // The planner is held only to the wedding's limit, not the vendor's.
            const planner = await ana.get(`/vendors/${bloom}`);
            assert.equal(planner.status, 200);
            const form = new FormData();
            form.append('_csrf', ana.csrfToken);
            form.append('kind', 'other');
            form.append('note', '');
            form.append('vendor_id', bloom);
            form.append('file', new Blob(['%PDF-1.4 test'], { type: 'application/pdf' }), 'planner.pdf');
            assert.equal((await ana.request('/files', { method: 'POST', body: form })).status, 302);
        } finally {
            await q(`DELETE FROM wedding_files WHERE name IN ('filler', 'allowed.pdf', 'over.pdf', 'planner.pdf');`);
        }
    });

    it('the event-day schedule: every item, but notes and contacts only on their own', async () => {
        const page = await flo.get('/schedule');
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Flowers set up/);
        assert.match(text, /Band soundcheck/);
        assert.match(text, /555-1111/);
        assert.match(text, /Use the side door/);
        assert.doesNotMatch(text, /555-2222|555-0202|Band only notes/);
        assert.doesNotMatch(page.body, /href="\/vendors\/(?!$)[^"]*"[^>]*>The Tides/);
    });

    it('the venue layout, read-only; appointments only when they are linked to them', async () => {
        const layout = await flo.get('/layout');
        assert.equal(layout.status, 200);
        assert.doesNotMatch(layout.body, /<form method="post" action="\/layout/);
        const appointments = textOf((await flo.get('/appointments')).body);
        assert.match(appointments, /Flower walkthrough/);
        assert.doesNotMatch(appointments, /Cake tasting/);
    });

    it('an appointment can only be linked to a vendor of the same wedding', async () => {
        const other = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        const otherWedding = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'oli@example.com';`
            )
        ).wedding_id;
        const foreign = (
            await one(`INSERT INTO vendors (wedding_id, name) VALUES ($1, 'Foreign') RETURNING id;`, [otherWedding])
        ).id;
        await ana.get('/appointments');
        const forged = await ana.post('/appointments', {
            title: 'Forged link',
            starts_on: '2027-05-03',
            vendor_id: foreign
        });
        assert.equal(forged.status, 400);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM appointments WHERE title = 'Forged link';`)).n, 0);
        await other.get('/');
    });

    it('every other wedding page and action is not found for a vendor', async () => {
        const { default: router } = await import('../../src/routes/index.js');
        const layers = router.stack.filter((layer) => layer.route);
        const loadsWedding = (layer) => layer.route.stack.some((s) => s.name === 'loadActiveWedding');
        const refuses = (layer) => layer.route.stack.some((s) => s.name === 'refuseVendor');
        const routes = layers.flatMap((layer) =>
            Object.keys(layer.route.methods).map((method) => ({
                key: `${method.toUpperCase()} ${layer.route.path}`,
                path: layer.route.path,
                method,
                layer
            }))
        );
        const unguarded = routes.filter((r) => loadsWedding(r.layer) && !refuses(r.layer) && !VENDOR_ROUTES.has(r.key));
        assert.deepEqual(
            unguarded.map((r) => r.key),
            [],
            'routes that load a wedding refuse vendors unless allowed'
        );

        // Account pages load the wedding optionally and must hide wedding data from vendors by
        // themselves, so the list is fixed: a new one fails here until it has been checked.
        const ACCOUNT_ROUTES = [
            'GET /calendar',
            'POST /calendar/events',
            'GET /calendar/events/:id/edit',
            'POST /calendar/events/:id/edit',
            'POST /calendar/events/:id/delete',
            'GET /calendar/appointments/:id/edit',
            'POST /calendar/appointments/:id/edit',
            'POST /calendar/appointments/:id/delete',
            'POST /calendar/sync',
            'GET /leads',
            'GET /leads/:id',
            'GET /library',
            'GET /library/messages/:id/edit',
            'GET /library/packages/:id/edit',
            'GET /library/questionnaires/:id/edit',
            'GET /library/questionnaires/new',
            'GET /planner',
            'GET /billing',
            // Only the planner's own figures; a wedding where they are a vendor is left out.
            'GET /business',
            // A planning company: its members and invites, never anyone's weddings.
            'GET /agency',
            'GET /agency/team',
            'POST /agency',
            'POST /agency/name',
            'POST /agency/invites',
            'POST /agency/invites/:id/delete',
            'POST /agency/members/:userId/delete',
            'POST /agency/leave',
            // Company cost codes: only its administrator writes them (tests/integration/time.test.js).
            'POST /agency/codes',
            'POST /agency/codes/:id/edit',
            'POST /agency/codes/:id/delete',
            // The planner's own rules; runs are shown only for weddings they own or edit, never one
            // where they are a vendor, and rules never run in such a wedding.
            'GET /automations',
            'POST /automations',
            'POST /automations/ready-made',
            'GET /automations/:id',
            'POST /automations/:id/edit',
            'POST /automations/:id/toggle',
            'POST /automations/:id/delete',
            'POST /billing/checkout',
            'POST /billing/portal',
            'GET /search',
            'GET /settings',
            'GET /settings/navigation',
            'GET /settings/navigation/icons/:id',
            // Their own account's data only (CLD-060): no wedding's records, just its name and their role.
            'GET /settings/export/account.zip',
            // A planner's own Stripe account for online invoice payments (CLD-033).
            'GET /settings/payments/refresh',
            'GET /settings/payments/return',
            'POST /settings/payments/connect',
            'GET /templates',
            'GET /templates/:id/edit',
            'GET /templates/new',
            'GET /time',
            'POST /leads',
            'POST /leads/form',
            'POST /leads/form/fields',
            'POST /leads/delete-selected',
            'POST /leads/:id/book',
            'POST /leads/:id/delete',
            'POST /leads/:id/edit',
            'POST /leads/:id/stage',
            'POST /library/messages',
            'POST /library/messages/:id/delete',
            'POST /library/messages/:id/edit',
            'POST /library/packages',
            'POST /library/packages/:id/delete',
            'POST /library/packages/:id/edit',
            'POST /library/questionnaires',
            'POST /library/questionnaires/:id/delete',
            'POST /library/questionnaires/:id/edit',
            'POST /library/tax-rates',
            'POST /library/tax-rates/:id/delete',
            'POST /planner/setup/hide',
            'POST /planner/weddings',
            'POST /planner/weddings/:id/open',
            // An email link: checks membership itself and only asks; a vendor is sent to the wedding's home.
            'GET /wedding/:id/go',
            'POST /settings/appearance',
            'POST /settings/become-planner',
            'POST /settings/business',
            'POST /settings/layout',
            'POST /settings/layout/reset',
            'POST /settings/navigation',
            'POST /settings/navigation/reset',
            'POST /settings/navigation/live',
            'POST /settings/notifications',
            'GET /feedback',
            'POST /feedback',
            'POST /settings/vendor-tasks',
            'POST /settings/navigation/groups',
            'POST /settings/navigation/icons',
            'POST /settings/navigation/icons/:id/delete',
            'POST /settings/sidebar',
            'POST /settings/password',
            'POST /settings/email',
            'POST /settings/account/delete',
            'POST /settings/profile',
            'POST /settings/reminders',
            'POST /templates/:id/default',
            'POST /templates/:id/delete',
            'POST /templates/:id/edit',
            'POST /templates/new',
            'POST /templates/:id/rename',
            'POST /time',
            'POST /time/:id/delete',
            'POST /time/rates',
            'POST /time/codes',
            'POST /time/codes/:id/edit',
            'POST /time/codes/:id/delete'
        ];
        const optional = routes
            .filter((r) => r.layer.route.stack.some((s) => s.name === 'loadOptionalWedding'))
            .map((r) => r.key)
            .sort();
        assert.deepEqual(optional, [...ACCOUNT_ROUTES].sort(), 'account pages were checked for vendors');

        const guestsBefore = (await one(`SELECT COUNT(*)::int AS n FROM guests WHERE wedding_id = $1;`, [weddingId])).n;
        await flo.get('/');
        for (const route of routes.filter((r) => refuses(r.layer) && !r.path.includes(':'))) {
            const response =
                route.method === 'get' ? await flo.get(route.path) : await flo.post(route.path, { name: 'Injected' });
            assert.equal(response.status, 404, `${route.key} is not found for a vendor`);
        }
        for (const path of [`/guests`, `/budget`, `/vendors/${bloom}/edit`, `/checklist`, `/decisions`, `/seating`]) {
            assert.equal((await flo.get(path)).status, 404, path);
        }
        const guestsAfter = (await one(`SELECT COUNT(*)::int AS n FROM guests WHERE wedding_id = $1;`, [weddingId])).n;
        assert.equal(guestsAfter, guestsBefore);
    });

    it('calendar, search and settings show nothing of the wedding to a vendor', async () => {
        const calendarPage = (await flo.get('/calendar?month=2027-01')).body;
        assert.doesNotMatch(textOf(calendarPage), /Private task|Deposit/);
        assert.doesNotMatch(
            calendarPage,
            new RegExp(`<option value="${weddingId}"`),
            'not in the calendar’s wedding filter'
        );
        const search = textOf((await flo.get('/search?q=Secret')).body);
        assert.doesNotMatch(search, /Secret Guest/);
        const settings = (await flo.get('/settings')).body;
        assert.doesNotMatch(settings, /ana@example\.com/, 'no member list');
        assert.doesNotMatch(settings, /id="members-heading"/);
    });

    it('the owner sees the vendor member, which no role change can turn into an editor', async () => {
        const settings = await ana.get('/settings');
        assert.match(textOf(settings.body), /Flo.*Vendor: Bloom/);
        const floId = (await one(`SELECT id FROM users WHERE email = 'flo@example.com';`)).id;
        await ana.post(`/settings/members/${floId}/role`, { role: 'editor' });
        assert.equal(
            (await one(`SELECT role FROM wedding_members WHERE user_id = $1 AND wedding_id = $2;`, [floId, weddingId]))
                .role,
            'vendor'
        );
    });

    it('deleting the vendor ends the access at once', async () => {
        await ana.get('/vendors');
        await ana.post(`/vendors/${bloom}/delete`, {});
        const after = await flo.get(`/vendors/${bloom}`);
        assert.notEqual(after.status, 200);
        const floId = (await one(`SELECT id FROM users WHERE email = 'flo@example.com';`)).id;
        assert.equal(
            (
                await one(`SELECT COUNT(*)::int AS n FROM wedding_members WHERE user_id = $1 AND wedding_id = $2;`, [
                    floId,
                    weddingId
                ])
            ).n,
            0
        );
    });

    it('a planner who is a vendor member can still take the wedding over (handover)', async () => {
        const pia = await registeredClient(app.baseUrl, 'Pia', 'pia@example.com');
        await q(`UPDATE users SET account_type = 'planner' WHERE email = 'pia@example.com';`);
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, 'vendor', $2 FROM users WHERE email = 'pia@example.com';`,
            [weddingId, band]
        );
        await ana.get('/settings');
        const handover = await ana.post('/settings/handover', { email: 'pia@example.com', confirm: 'yes' });
        assert.equal(handover.status, 302, `handover form: ${handover.status}`);
        const token = (await one(`SELECT token FROM wedding_invites WHERE role = 'planner';`)).token;
        await pia.get(`/invite/${token}`);
        const accepted = await pia.post(`/invite/${token}/accept`);
        assert.ok(accepted.status < 500, 'no server error');
        const member = await one(
            `SELECT wm.role, wm.vendor_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'pia@example.com' AND wm.wedding_id = $1;`,
            [weddingId]
        );
        assert.deepEqual(member, { role: 'owner', vendor_id: null });
    });
});
