import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// CLD-046 / QA-003: the role matrix in docs/architecture/authorization-and-tenancy.md, checked
// against the real route table, and a sweep proving that one planner cannot read or change
// another planner's weddings, clients or account records through any route.

const PASSWORD = 'correct horse battery';
// Every text of planner Alpha's data contains this, so a leak shows up in any page body.
const MARK = 'ALPHASECRET';

/** Which roles each named guard lets through (planner wedding). Mirrors the documented matrix. */
const GUARD_ROLES = {
    'requireWeddingRole:editor': ['owner', 'editor', 'client'],
    'requireWeddingRole:owner': ['owner'],
    requireOwnerEvenLapsed: ['owner'],
    'requireDecisionRight:ask': ['owner', 'editor'],
    'requireDecisionRight:answer': ['client'],
    'requireInvoiceRight:view': ['owner', 'editor', 'client'],
    'requireInvoiceRight:manage': ['owner', 'editor'],
    'requireInvoiceRight:remove': ['owner', 'editor'],
    'requireInvoiceRight:pay': ['client'],
    requireEditorOrVendor: ['owner', 'editor', 'client', 'vendor'],
    requireVendorMember: ['vendor'],
    requireEmailLogReader: ['owner', 'editor']
};

// The rule on every wedding route that is not the plain `editor` chain, written out by hand so a
// route that moves to a weaker chain fails here (the sweeps below follow the route table, so they
// alone would not notice). Writes with no rule at all can be made by any member, even a viewer.
const PINNED_RULES = {
    'requireWeddingRole:owner': [
        'POST /wedding/date',
        'POST /wedding/archive',
        'POST /wedding/unarchive',
        'POST /vendors/:id/invite',
        'POST /settings/wedding',
        'POST /settings/wedding/delete',
        'POST /settings/invites',
        'POST /settings/handover',
        'POST /settings/invites/:id/delete',
        'POST /settings/members/colleague',
        'POST /settings/members/:userId/role',
        'POST /settings/members/:userId/delete'
    ],
    requireOwnerEvenLapsed: ['GET /settings/export/wedding.zip'],
    requireEmailLogReader: ['GET /emails'],
    'requireDecisionRight:ask': [
        'POST /decisions',
        'GET /decisions/:id/edit',
        'POST /decisions/:id/edit',
        'POST /decisions/:id/reopen',
        'POST /decisions/:id/delete',
        'POST /questionnaires/send',
        'POST /questionnaires/:id/delete'
    ],
    'requireDecisionRight:answer': ['POST /decisions/:id/answer', 'POST /questionnaires/:id/answers'],
    'requireInvoiceRight:view': [
        'GET /invoices',
        'GET /invoices/:id',
        'GET /invoices/:id/print',
        'GET /invoices/:id/payments/:pid/receipt'
    ],
    'requireInvoiceRight:manage': [
        'POST /invoices',
        'POST /invoices/:id/discount',
        'POST /invoices/:id/edit',
        'POST /invoices/:id/lines',
        'POST /invoices/:id/lines/:lineId/delete',
        'POST /invoices/:id/installments',
        'POST /invoices/:id/installments/:iid/delete',
        'POST /invoices/:id/payments',
        'POST /invoices/:id/payments/:pid/delete',
        'POST /invoices/:id/send'
    ],
    'requireInvoiceRight:remove': ['POST /invoices/:id/void', 'POST /invoices/:id/delete'],
    'requireInvoiceRight:pay': ['POST /invoices/:id/pay', 'GET /invoices/:id/paid'],
    requireEditorOrVendor: ['POST /files', 'POST /vendors/:id/proposals'],
    requireVendorMember: ['POST /schedule/:id/confirm'],
    none: ['POST /settings/leave']
};

// Routes that are reached by an unguessable token or key, not by a session: the token is the
// authority (see the public-link table in the authorization document and route-access.test.js).
const TOKEN_ROUTES = new Set([
    'GET /rsvp/:token',
    'POST /rsvp/:token',
    'GET /invite/:token',
    'POST /invite/:token/accept',
    'POST /invite/:token/decline',
    'GET /inquire/:key',
    'POST /inquire/:key',
    'GET /inquire/:key/embed',
    'POST /inquire/:key/embed',
    'GET /calendar/feed/:token.ics',
    // A company invite shows the company's name to whoever holds the link; only the invited
    // planner can accept it (tests/integration/agency.test.js).
    'GET /agency/join/:token',
    'POST /agency/join/:token/accept',
    'GET /w/:slug',
    'GET /css/custom/:key.css'
]);

// Requests the cross-planner sweep leaves out because they end the attacker's own session or
// move them out of their own wedding; each is covered on its own below or in its feature's tests.
const SWEEP_SKIP = new Set(['POST /logout', 'POST /settings/leave', 'POST /wedding/switch', 'POST /settings/password']);

/** Which of Alpha's records a route parameter names, by the route's path. */
const PARAM_TABLES = [
    [/^\/agency\/invites\/:id/, 'id', 'agency_invites'],
    [/^\/agency\/members\/:userId/, 'userId', 'agency_planner'],
    [/^\/agency\/join\/:token/, 'token', 'agency_token'],
    [/^\/agency\/codes\/:id/, 'id', 'agency_cost_codes'],
    [/^\/(calendar\/)?appointments\/:id/, 'id', 'appointments'],
    [/^\/automations\/:id/, 'id', 'automations'],
    [/^\/calendar\/events\/:id/, 'id', 'calendar_events'],
    [/^\/checklist\/:id/, 'id', 'checklist_tasks'],
    [/^\/decisions\/:id/, 'id', 'decisions'],
    [/^\/files\/:id/, 'id', 'wedding_files'],
    [/^\/guests\/:id/, 'id', 'guests'],
    [/^\/hotels\/:id/, 'id', 'hotel_blocks'],
    [/^\/hotels\/:id\/guests\/:guestId/, 'guestId', 'guests'],
    [/^\/invoices\/:id/, 'id', 'invoices'],
    [/^\/invoices\/:id\/payments\/:pid/, 'pid', 'invoice_payments'],
    [/^\/invoices\/:id\/installments\/:iid/, 'iid', 'invoice_installments'],
    [/^\/invoices\/:id\/lines\/:lineId/, 'lineId', 'invoice_lines'],
    [/^\/leads\/:id/, 'id', 'leads'],
    [/^\/library\/messages\/:id/, 'id', 'message_templates'],
    [/^\/library\/packages\/:id/, 'id', 'service_packages'],
    [/^\/library\/questionnaires\/:id/, 'id', 'questionnaires'],
    [/^\/library\/tax-rates\/:id/, 'id', 'tax_rates'],
    [/^\/payments\/:id/, 'id', 'vendor_payments'],
    [/^\/questionnaires\/:id/, 'id', 'wedding_questionnaires'],
    [/^\/schedule\/:id/, 'id', 'schedule_items'],
    [/^\/vendors\/:id/, 'id', 'vendors'],
    [/^\/budget\/categories\/:id/, 'id', 'budget_categories'],
    [/^\/budget\/expenses\/:id/, 'id', 'budget_items'],
    [/^\/colors\/:id/, 'id', 'wedding_colors'],
    [/^\/fields\/:id/, 'id', 'custom_fields'],
    [/^\/gifts\/:id/, 'id', 'gifts'],
    [/^\/inspiration\/:id/, 'id', 'inspiration_photos'],
    [/^\/layout\/items\/:id/, 'id', 'layout_items'],
    [/^\/layout\/rooms\/:id/, 'id', 'venue_rooms'],
    [/^\/music\/tracks\/:id/, 'id', 'music_tracks'],
    [/^\/music\/sections\/:section/, 'section', 'music_section'],
    [/^\/planner\/weddings\/:id/, 'id', 'weddings'],
    [/^\/wedding\/:id/, 'id', 'weddings'],
    [/^\/proposals\/:id/, 'id', 'vendor_proposals'],
    [/^\/seating\/guests\/:id/, 'id', 'guests'],
    [/^\/seating\/tables\/:id/, 'id', 'seating_tables'],
    [/^\/settings\/invites\/:id/, 'id', 'wedding_invites'],
    [/^\/settings\/navigation\/icons\/:id/, 'id', 'nav_icons'],
    [/^\/settings\/members\/:userId/, 'userId', 'member_user'],
    [/^\/templates\/:id/, 'id', 'templates'],
    [/^\/time\/:id/, 'id', 'time_entries'],
    [/^\/time\/codes\/:id/, 'id', 'cost_codes']
];

// How the fingerprint below selects one tenant's rows, beyond `wedding_id` and `user_id`.
// A planning company belongs to the tenant when one of the tenant's people is in it.
const AGENCY_OF_TENANT = 'SELECT agency_id FROM agency_members WHERE user_id = ANY($2)';
const INVOICE_CHILD_TABLES = ['invoice_lines', 'invoice_installments', 'invoice_payments'];
const NOT_TENANT_DATA = new Set(['schema_migrations', 'session', 'stripe_events', 'founding_counter']);

/** A filled-in form that passes most validators, with every id-like field forged to `ids`. */
const forgedForm = (ids) => ({
    name: 'Forged',
    title: 'Forged',
    text: 'Forged',
    label: 'Forged',
    description: 'Forged',
    body: 'Forged',
    email: 'forged@example.com',
    amount: '10',
    price: '10',
    quantity: '1',
    unit_price: '10',
    minutes: '30',
    worked_on: '2027-01-01',
    starts_on: '2027-01-01',
    starts_at: '10:00',
    due_date: '2027-01-01',
    due_on: '2027-01-01',
    received_on: '2027-01-01',
    issued_on: '2027-01-01',
    method: 'cash',
    kind: 'other',
    role: 'editor',
    status: 'Booked',
    stage: 'contract',
    seats: '8',
    rooms: '5',
    hex: '#123456',
    rsvp: 'Declined',
    rating: '1',
    confirm: 'yes',
    wedding_id: ids.weddings,
    vendor_id: ids.vendors,
    guest_id: ids.guests,
    table_id: ids.seating_tables,
    room_id: ids.venue_rooms,
    decision_id: ids.decisions,
    template_id: ids.templates,
    package_id: ids.service_packages,
    questionnaire_id: ids.questionnaires,
    lead_id: ids.leads,
    invoice_id: ids.invoices,
    hotel_block_id: ids.hotel_blocks,
    category_id: ids.budget_categories,
    user_id: ids.member_user
});

describe('role matrix and cross-planner isolation', { skip: skipWithoutDb }, () => {
    let app;
    let routes;
    let alpha;
    let beta;
    const team = {};
    const ids = {};
    let alphaUserId;
    let betaWeddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];

    const registerPlanner = async (name, email, business) => {
        const client = new TestClient(app.baseUrl);
        await client.get('/register?as=planner');
        const done = await client.post('/register', {
            as: 'planner',
            name,
            email,
            business_name: business,
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        assert.equal(done.status, 302, `planner ${email} registered`);
        await client.get('/planner');
        return client;
    };

    const shareLink = async (role) => {
        const tokens = async () =>
            new Set([...(await alpha.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]));
        const known = await tokens();
        await alpha.post('/settings/invites', { email: '', role });
        return [...(await tokens())].find((token) => !known.has(token));
    };

    /**
     * A fingerprint of every row one tenant owns: rows of its weddings, rows of its people's
     * accounts, and invoice children. Any change by a request that should be refused shows here.
     */
    const fingerprint = async (weddingIds, userIds) => {
        const tables = (
            await q(
                `SELECT table_name,
                        bool_or(column_name = 'wedding_id') AS by_wedding,
                        bool_or(column_name = 'user_id') AS by_user
                   FROM information_schema.columns WHERE table_schema = 'public'
                  GROUP BY table_name ORDER BY table_name;`
            )
        ).rows;
        const parts = {};
        for (const { table_name: table, by_wedding: byWedding, by_user: byUser } of tables) {
            if (NOT_TENANT_DATA.has(table)) continue;
            let where;
            if (table === 'weddings') where = 'id = ANY($1)';
            else if (table === 'agencies') where = `id IN (${AGENCY_OF_TENANT})`;
            else if (table === 'agency_invites') where = `agency_id IN (${AGENCY_OF_TENANT})`;
            else if (table === 'cost_codes') where = `user_id = ANY($2) OR agency_id IN (${AGENCY_OF_TENANT})`;
            else if (table === 'users') where = 'id = ANY($2)';
            else if (INVOICE_CHILD_TABLES.includes(table))
                where = 'invoice_id IN (SELECT id FROM invoices WHERE wedding_id = ANY($1))';
            else if (byWedding && byUser) where = 'wedding_id = ANY($1) OR user_id = ANY($2)';
            else if (byWedding) where = 'wedding_id = ANY($1)';
            else if (byUser) where = 'user_id = ANY($2)';
            else throw new Error(`No tenant scope for table ${table}: add it to the fingerprint`);
            // Every request a person makes refreshes their own last_seen_at; nothing else may change.
            const row = table === 'users' ? "(to_jsonb(t) - 'last_seen_at')" : 't';
            parts[table] = (
                await q(
                    `SELECT count(*)::int AS n, md5(coalesce(string_agg(${row}::text, '|' ORDER BY ${row}::text), '')) AS h
                       FROM ${table} t WHERE (${where}) AND cardinality($1::uuid[]) + cardinality($2::uuid[]) >= 0;`,
                    [weddingIds, userIds]
                )
            ).rows[0];
        }
        return parts;
    };

    const pathFor = (route, values) =>
        route.path.replace(/:(\w+)/g, (_, param) => {
            const entry = PARAM_TABLES.filter(([pattern, name]) => name === param && pattern.test(route.path)).pop();
            if (!entry) throw new Error(`No id mapping for :${param} in ${route.key}: add it to PARAM_TABLES`);
            return values[entry[2]];
        });

    const send = async (client, route, path, form) =>
        route.method === 'get' ? client.get(path) : client.post(path, form);

    before(async () => {
        app = await startTestApp();
        const { default: router } = await import('../../src/routes/index.js');
        routes = router.stack
            .filter((layer) => layer.route)
            .flatMap((layer) =>
                Object.keys(layer.route.methods).map((method) => ({
                    key: `${method.toUpperCase()} ${layer.route.path}`,
                    path: layer.route.path,
                    method,
                    guards: layer.route.stack.map((s) => s.name)
                }))
            );

        // Planner Alpha: one client wedding with a couple (client), an assistant (editor) and a viewer.
        alpha = await registerPlanner('Alpha', 'alpha@example.com', `${MARK} Plans`);
        await alpha.post('/planner/weddings', { name: `${MARK} Wedding`, wedding_date: '2027-06-12' });
        ids.weddings = (await one(`SELECT id FROM weddings WHERE name = $1;`, [`${MARK} Wedding`])).id;
        alphaUserId = (await one(`SELECT id FROM users WHERE email = 'alpha@example.com';`)).id;
        await alpha.post('/wedding/switch', { wedding_id: ids.weddings, return_to: '/' });
        for (const [role, name] of [
            ['client', 'Cora'],
            ['editor', 'Eddie'],
            ['viewer', 'Vic']
        ]) {
            const token = await shareLink(role);
            const person = await registeredClient(app.baseUrl, name, `${name.toLowerCase()}@example.com`);
            await person.get(`/invite/${token}`);
            await person.post(`/invite/${token}/accept`);
            await person.post('/wedding/switch', { wedding_id: ids.weddings, return_to: '/' });
            team[role] = person;
        }
        ids.member_user = (await one(`SELECT id FROM users WHERE email = 'cora@example.com';`)).id;
        assert.deepEqual(
            (
                await q(
                    `SELECT u.email, wm.role FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                      WHERE wm.wedding_id = $1 ORDER BY u.email;`,
                    [ids.weddings]
                )
            ).rows.map((r) => `${r.email}:${r.role}`),
            ['alpha@example.com:owner', 'cora@example.com:client', 'eddie@example.com:editor', 'vic@example.com:viewer']
        );

        // One record of every kind, each carrying the marker.
        const w = ids.weddings;
        const insert = async (table, sql, params) => {
            ids[table] = (await one(sql, params)).id;
        };
        await insert(
            'vendors',
            `INSERT INTO vendors (wedding_id, name, status, contract_total, phone) VALUES ($1, $2, 'Booked', 2400, '555-0101') RETURNING id;`,
            [w, `${MARK} Florist`]
        );
        await insert(
            'vendor_payments',
            `INSERT INTO vendor_payments (wedding_id, vendor_id, label, amount, due_date) VALUES ($1, $2, $3, 600, '2027-01-10') RETURNING id;`,
            [w, ids.vendors, `${MARK} deposit`]
        );
        await insert(
            'vendor_proposals',
            `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, amount) VALUES ($1, $2, $3, 300) RETURNING id;`,
            [w, ids.vendors, `${MARK} proposal`]
        );
        await insert(
            'seating_tables',
            `INSERT INTO seating_tables (wedding_id, name, seats) VALUES ($1, $2, 8) RETURNING id;`,
            [w, `${MARK} table`]
        );
        await insert(
            'hotel_blocks',
            `INSERT INTO hotel_blocks (wedding_id, name, rooms) VALUES ($1, $2, 10) RETURNING id;`,
            [w, `${MARK} hotel`]
        );
        await insert(
            'guests',
            `INSERT INTO guests (wedding_id, name, rsvp_token, table_id, hotel_block_id) VALUES ($1, $2, 'alpha-rsvp-token-0123456789', $3, $4) RETURNING id;`,
            [w, `${MARK} guest`, ids.seating_tables, ids.hotel_blocks]
        );
        await insert(
            'checklist_tasks',
            `INSERT INTO checklist_tasks (wedding_id, text, due_date) VALUES ($1, $2, '2027-01-12') RETURNING id;`,
            [w, `${MARK} task`]
        );
        await insert(
            'schedule_items',
            `INSERT INTO schedule_items (wedding_id, starts_at, title, notes) VALUES ($1, '14:00', $2, $2) RETURNING id;`,
            [w, `${MARK} first dance`]
        );
        await insert(
            'appointments',
            `INSERT INTO appointments (wedding_id, title, starts_on) VALUES ($1, $2, '2027-05-01') RETURNING id;`,
            [w, `${MARK} tasting`]
        );
        await insert(
            'decisions',
            `INSERT INTO decisions (wedding_id, title, details) VALUES ($1, $2, $2) RETURNING id;`,
            [w, `${MARK} decision`]
        );
        await insert(
            'budget_categories',
            `INSERT INTO budget_categories (wedding_id, name, planned) VALUES ($1, $2, 1000) RETURNING id;`,
            [w, `${MARK} category`]
        );
        await insert(
            'budget_items',
            `INSERT INTO budget_items (wedding_id, name, category, amount) VALUES ($1, $2, 'Other', 50) RETURNING id;`,
            [w, `${MARK} expense`]
        );
        await insert(
            'wedding_colors',
            `INSERT INTO wedding_colors (wedding_id, hex, name) VALUES ($1, '#aa3344', $2) RETURNING id;`,
            [w, `${MARK} red`]
        );
        await insert(
            'custom_fields',
            `INSERT INTO custom_fields (wedding_id, entity, label, type) VALUES ($1, 'guest', $2, 'text') RETURNING id;`,
            [w, `${MARK} field`]
        );
        await insert(
            'gifts',
            `INSERT INTO gifts (wedding_id, description, from_name) VALUES ($1, $2, $2) RETURNING id;`,
            [w, `${MARK} gift`]
        );
        await insert(
            'inspiration_photos',
            `INSERT INTO inspiration_photos (wedding_id, photo_id, thumb_url, full_url, alt_desc) VALUES ($1, 'p1', 'https://images.unsplash.com/t', 'https://images.unsplash.com/f', $2) RETURNING id;`,
            [w, `${MARK} photo`]
        );
        await insert(
            'venue_rooms',
            `INSERT INTO venue_rooms (wedding_id, name, width, depth) VALUES ($1, $2, 60, 40) RETURNING id;`,
            [w, `${MARK} hall`]
        );
        await insert(
            'layout_items',
            `INSERT INTO layout_items (wedding_id, kind, label, x, y, width, depth, room_id) VALUES ($1, 'fixture', $2, 1, 1, 4, 4, $3) RETURNING id;`,
            [w, `${MARK} bar`, ids.venue_rooms]
        );
        await insert('music_section', `INSERT INTO music_sections (wedding_id, name) VALUES ($1, $2) RETURNING id;`, [
            w,
            `${MARK} set`
        ]);
        await insert(
            'music_tracks',
            `INSERT INTO music_tracks (wedding_id, section_id, track_id, track_name) VALUES ($1, $2, 't1', $3) RETURNING id;`,
            [w, ids.music_section, `${MARK} song`]
        );
        await insert(
            'wedding_files',
            `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data) VALUES ($1, $2, 'contract', $3, 'application/pdf', 4, '\\x25504446') RETURNING id;`,
            [w, ids.vendors, `${MARK}.pdf`]
        );
        await insert(
            'wedding_questionnaires',
            `INSERT INTO wedding_questionnaires (wedding_id, title, questions) VALUES ($1, $2, '[]') RETURNING id;`,
            [w, `${MARK} questionnaire`]
        );
        await insert(
            'invoices',
            `INSERT INTO invoices (wedding_id, issuer_id, number, title, issued_on, due_on) VALUES ($1, $2, 1, $3, '2027-01-01', '2027-01-31') RETURNING id;`,
            [w, alphaUserId, `${MARK} invoice`]
        );
        await insert(
            'invoice_lines',
            `INSERT INTO invoice_lines (invoice_id, description, quantity, unit_price) VALUES ($1, $2, 1, 900) RETURNING id;`,
            [ids.invoices, `${MARK} line`]
        );
        await insert(
            'invoice_installments',
            `INSERT INTO invoice_installments (invoice_id, label, amount, due_on) VALUES ($1, $2, 900, '2027-02-01') RETURNING id;`,
            [ids.invoices, `${MARK} installment`]
        );
        await insert(
            'invoice_payments',
            `INSERT INTO invoice_payments (invoice_id, receipt_no, kind, amount, received_on, method) VALUES ($1, 1, 'payment', 100, '2027-01-05', 'cash') RETURNING id;`,
            [ids.invoices]
        );
        await insert(
            'wedding_invites',
            `INSERT INTO wedding_invites (wedding_id, invited_by, invited_email, role) VALUES ($1, $2, 'alphasecret-invitee@example.com', 'viewer') RETURNING id;`,
            [w, alphaUserId]
        );
        // Alpha's own account records.
        // A menu icon whose bytes carry the marker too, so serving it to anyone else would show.
        await insert(
            'nav_icons',
            `INSERT INTO nav_icons (user_id, name, content_type, size, data) VALUES ($1, $2, 'image/png', $4, $3) RETURNING id;`,
            [
                alphaUserId,
                `${MARK} icon`,
                Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(MARK)]),
                8 + MARK.length
            ]
        );
        await insert('leads', `INSERT INTO leads (user_id, name, notes) VALUES ($1, $2, $2) RETURNING id;`, [
            alphaUserId,
            `${MARK} lead`
        ]);
        await insert(
            'message_templates',
            `INSERT INTO message_templates (user_id, kind, name, body) VALUES ($1, 'email', $2, $2) RETURNING id;`,
            [alphaUserId, `${MARK} message`]
        );
        await insert(
            'questionnaires',
            `INSERT INTO questionnaires (user_id, title, questions) VALUES ($1, $2, '[]') RETURNING id;`,
            [alphaUserId, `${MARK} form`]
        );
        await insert(
            'service_packages',
            `INSERT INTO service_packages (user_id, name, price) VALUES ($1, $2, 5000) RETURNING id;`,
            [alphaUserId, `${MARK} package`]
        );
        await insert('tax_rates', `INSERT INTO tax_rates (user_id, name, rate) VALUES ($1, $2, 6.25) RETURNING id;`, [
            alphaUserId,
            `${MARK} tax`
        ]);
        await insert(
            'templates',
            `INSERT INTO templates (user_id, kind, name, items) VALUES ($1, 'checklist', $2, '[]') RETURNING id;`,
            [alphaUserId, `${MARK} template`]
        );
        await insert(
            'automations',
            `INSERT INTO automations (user_id, name, trigger, template_id) VALUES ($1, $2, 'vendor_booked', $3) RETURNING id;`,
            [alphaUserId, `${MARK} automation`, ids.templates]
        );
        await insert(
            'calendar_events',
            `INSERT INTO calendar_events (user_id, title, starts_on) VALUES ($1, $2, '2027-03-03') RETURNING id;`,
            [alphaUserId, `${MARK} event`]
        );
        await insert(
            'time_entries',
            `INSERT INTO time_entries (wedding_id, user_id, worked_on, minutes, note) VALUES ($1, $2, '2027-01-02', 60, $3) RETURNING id;`,
            [w, alphaUserId, `${MARK} hours`]
        );
        await q(`INSERT INTO emergency_info (wedding_id, notes) VALUES ($1, $2);`, [w, `${MARK} emergency`]);
        await insert('cost_codes', `INSERT INTO cost_codes (user_id, name, rate) VALUES ($1, $2, 90) RETURNING id;`, [
            alphaUserId,
            `${MARK} service`
        ]);

        // Alpha's planning company, with a second planner and a pending invite.
        await alpha.post('/agency', { name: `${MARK} Company` });
        const pat = await registerPlanner('Pat', 'pat@example.com', 'Pat Plans');
        await alpha.post('/agency/invites', { email: 'pat@example.com' });
        const patToken = (await one(`SELECT token FROM agency_invites WHERE invited_email = 'pat@example.com';`)).token;
        assert.equal((await pat.post(`/agency/join/${patToken}/accept`, {})).location, '/agency', 'Pat joined');
        ids.agency_planner = (await one(`SELECT id FROM users WHERE email = 'pat@example.com';`)).id;
        await alpha.post('/agency/invites', { email: 'alphasecret-planner@example.com' });
        const pending = await one(
            `SELECT id, token FROM agency_invites WHERE invited_email = 'alphasecret-planner@example.com';`
        );
        ids.agency_invites = pending.id;
        ids.agency_token = pending.token;
        ids.agency_cost_codes = (
            await one(
                `INSERT INTO cost_codes (agency_id, name, rate)
                 SELECT agency_id, $2, 120 FROM agency_members WHERE user_id = $1 RETURNING id;`,
                [alphaUserId, `${MARK} company service`]
            )
        ).id;

        // Planner Beta: a separate planner with a client wedding of their own.
        beta = await registerPlanner('Beta', 'beta@example.com', 'Beta Plans');
        await beta.post('/planner/weddings', { name: 'Beta Wedding', wedding_date: '2027-08-01' });
        betaWeddingId = (await one(`SELECT id FROM weddings WHERE name = 'Beta Wedding';`)).id;
        await beta.post('/wedding/switch', { wedding_id: betaWeddingId, return_to: '/' });
    });
    after(() => app?.close());

    const alphaTenant = async () => {
        const users = (
            await q(
                `SELECT user_id FROM wedding_members WHERE wedding_id = $1
                 UNION SELECT user_id FROM agency_members WHERE agency_id IN (SELECT agency_id FROM agency_members WHERE user_id = $2);`,
                [ids.weddings, alphaUserId]
            )
        ).rows.map((r) => r.user_id);
        return fingerprint([ids.weddings], users);
    };

    it('every wedding route carries the rule the documented matrix gives it', () => {
        const ruleOf = (route) => {
            const rules = route.guards.filter((g) => g in GUARD_ROLES);
            assert.ok(rules.length <= 1, `${route.key} has one role rule, not ${rules.join(' + ')}`);
            return rules[0] ?? 'none';
        };
        const actual = {};
        for (const route of routes.filter((r) => r.guards.includes('loadActiveWedding'))) {
            const rule = ruleOf(route);
            // Plain editor writes and read pages are the default; everything else is pinned.
            if (rule === 'requireWeddingRole:editor' || (rule === 'none' && route.method === 'get')) continue;
            (actual[rule] ??= []).push(route.key);
        }
        for (const list of Object.values(actual)) list.sort();
        const expected = Object.fromEntries(
            Object.entries(PINNED_RULES).map(([rule, list]) => [rule, [...list].sort()])
        );
        assert.deepEqual(actual, expected);
    });

    for (const role of ['editor', 'client', 'viewer']) {
        it(`${role === 'editor' ? 'an' : 'a'} ${role} in a planner wedding is refused every action outside their role, and nothing changes`, async () => {
            const before = await alphaTenant();
            const person = team[role];
            await person.get('/');
            const refused = routes.filter((r) => {
                const rule = r.guards.find((g) => g in GUARD_ROLES);
                return r.guards.includes('loadActiveWedding') && rule && !GUARD_ROLES[rule].includes(role);
            });
            assert.ok(refused.length > 0);
            for (const route of refused) {
                const path = pathFor(route, ids);
                const response = await send(person, route, path, forgedForm(ids));
                assert.ok(response.status < 500, `${route.key} as ${role}: ${response.status}`);
                if (route.method === 'get') {
                    assert.notEqual(response.status, 200, `${route.key} is not shown to a ${role}`);
                }
            }
            assert.deepEqual(await alphaTenant(), before, `a ${role} changed nothing`);
        });
    }

    it('a couple (client) never reaches planner-only account pages', async () => {
        const cora = team.client;
        const plannerRoutes = routes.filter((r) => r.guards.includes('requirePlanner'));
        assert.ok(plannerRoutes.length > 0);
        const before = await fingerprint([ids.weddings], [ids.member_user]);
        for (const route of plannerRoutes) {
            const response = await send(cora, route, pathFor(route, ids), forgedForm(ids));
            assert.equal(response.status, 404, `${route.key} is not found for a couple`);
        }
        assert.deepEqual(await fingerprint([ids.weddings], [ids.member_user]), before);
        assert.equal(
            (
                await one(`SELECT count(*)::int AS n FROM wedding_members WHERE user_id = $1 AND role = 'owner';`, [
                    ids.member_user
                ])
            ).n,
            1,
            'only the wedding Cora made for herself at sign-up'
        );
    });

    it('a planner cannot switch into or open another planner’s wedding', async () => {
        const switched = await beta.post('/wedding/switch', { wedding_id: ids.weddings, return_to: '/' });
        assert.ok(switched.status < 500);
        const opened = await beta.post(`/planner/weddings/${ids.weddings}/open`, {});
        assert.ok(opened.status < 500);
        for (const path of ['/', '/guests', '/vendors', '/budget', '/planner']) {
            assert.doesNotMatch((await beta.get(path)).body, new RegExp(MARK), `${path} after the attempts`);
        }
    });

    it('another planner gets nothing from any route given this planner’s ids, and changes nothing', async () => {
        const before = await alphaTenant();
        const betaBefore = (
            await one(`SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id = $1;`, [ids.weddings])
        ).n;
        await beta.get('/');
        const swept = routes.filter(
            (r) => r.guards.includes('requireLogin') && !TOKEN_ROUTES.has(r.key) && !SWEEP_SKIP.has(r.key)
        );
        assert.ok(swept.length > 150, `swept ${swept.length} routes`);
        for (const route of swept) {
            const path = pathFor(route, ids);
            const response = await send(beta, route, path, forgedForm(ids));
            assert.ok(response.status < 500, `${route.key}: ${response.status}`);
            assert.doesNotMatch(response.body, new RegExp(MARK), `${route.key} shows nothing of Alpha’s`);
            if (response.location) {
                assert.doesNotMatch(
                    (await beta.get(response.location)).body,
                    new RegExp(MARK),
                    `${route.key} → ${response.location}`
                );
            }
        }
        assert.deepEqual(await alphaTenant(), before, 'Alpha’s weddings and accounts are unchanged');
        assert.equal(
            (await one(`SELECT count(*)::int AS n FROM wedding_members WHERE wedding_id = $1;`, [ids.weddings])).n,
            betaBefore,
            'nobody joined Alpha’s wedding'
        );
    });

    it('cross-wedding views (calendar, search, planner pages) show nothing of another planner', async () => {
        await beta.post('/wedding/switch', { wedding_id: betaWeddingId, return_to: '/' });
        for (const path of [
            '/calendar?month=2027-01',
            '/calendar?month=2027-05',
            `/calendar?wedding=${ids.weddings}`,
            '/search?q=phasecr',
            '/planner',
            '/business',
            '/leads',
            '/library',
            '/templates',
            `/time?wedding=${ids.weddings}`,
            '/activity',
            `/questionnaires?wedding=${ids.weddings}`
        ]) {
            const page = await beta.get(path);
            assert.ok(page.status < 500, path);
            assert.doesNotMatch(page.body, new RegExp(MARK), path);
        }
        // Alpha does see their own data, so the marker would have shown had it leaked.
        await alpha.post('/wedding/switch', { wedding_id: ids.weddings, return_to: '/' });
        assert.match((await alpha.get('/search?q=phasecr')).body, new RegExp(MARK));
    });
});
