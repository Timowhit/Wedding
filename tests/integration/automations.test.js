import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMATION_LIMIT } from '../../src/constants.js';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-090: a planner's own rules. When a vendor is booked or a decision approved in one of their
// client weddings, the tasks of their chosen checklist template are added, once per vendor or decision.

const PASSWORD = 'correct horse battery';
const WEDDING_DATE = '2031-06-14';
const PHOTO_ITEMS = [
    { text: 'Send the shot list', category: 'Photography', daysBefore: 30 },
    { text: 'Confirm the second shooter', category: 'Photography', daysBefore: 14 }
];
const VENUE_ITEMS = [{ text: 'Walk the venue with the couple', category: 'Venue', daysBefore: 60 }];
// Only the templates' tasks: booking a vendor also adds its standard tasks (REQ-077).
const TEMPLATE_TEXTS = [...PHOTO_ITEMS, ...VENUE_ITEMS].map((item) => item.text).concat('Boom task');
const STRIPE_ENV = {
    STRIPE_SECRET_KEY: 'sk_test_fake',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    STRIPE_PRICE_SOLO_MONTH: 'price_solo_m',
    STRIPE_PRICE_SOLO_YEAR: 'price_solo_y',
    STRIPE_PRICE_PROFESSIONAL_MONTH: 'price_pro_m',
    STRIPE_PRICE_PROFESSIONAL_YEAR: 'price_pro_y',
    STRIPE_PRICE_AGENCY_MONTH: 'price_agency_m',
    STRIPE_PRICE_AGENCY_YEAR: 'price_agency_y'
};

const registerPlanner = async (baseUrl, name, email) => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', { as: 'planner', name, email, password: PASSWORD, confirm_password: PASSWORD });
    return client;
};

/** The page's text without tags, so assertions read like what a person sees. */
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

describe('automations (REQ-090)', { skip: skipWithoutDb }, () => {
    let app;
    let pat; // planner who owns the client wedding
    let quinn; // another planner, not in the wedding
    let cora; // the couple (client)
    let weddingId;
    let photoTemplate;
    let venueTemplate;
    let quinnTemplate;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const tasks = async () =>
        (
            await q(
                `SELECT text, to_char(due_date, 'YYYY-MM-DD') AS due FROM checklist_tasks
                 WHERE wedding_id = $1 AND text = ANY($2) ORDER BY text;`,
                [weddingId, TEMPLATE_TEXTS]
            )
        ).rows.map((row) => `${row.text} ${row.due}`);
    const clear = async () => {
        await q('DELETE FROM checklist_tasks WHERE wedding_id = $1;', [weddingId]);
        await q('DELETE FROM automations;');
        await q('DELETE FROM vendors WHERE wedding_id = $1;', [weddingId]);
        await q('DELETE FROM decisions WHERE wedding_id = $1;', [weddingId]);
    };
    const saveTemplate = async (email, name, items) =>
        (
            await one(
                `INSERT INTO templates (user_id, kind, name, items)
                 SELECT id, 'checklist', $2, $3::jsonb FROM users WHERE email = $1 RETURNING id;`,
                [email, name, JSON.stringify(items)]
            )
        ).id;
    const addRule = async (client, fields) => {
        await client.get('/automations');
        return client.post('/automations', {
            name: 'Rule',
            trigger: 'vendor_booked',
            category: '',
            title_contains: '',
            template_id: photoTemplate,
            ...fields
        });
    };
    const ruleId = async (name) => (await one('SELECT id FROM automations WHERE name = $1;', [name]))?.id;
    const addVendor = async (client, name, category, status = 'Researching') => {
        await client.get('/vendors');
        const response = await client.post('/vendors', {
            name,
            category,
            phone: '',
            email: '',
            website: '',
            notes: '',
            status
        });
        return { response, id: (await one('SELECT id FROM vendors WHERE name = $1;', [name]))?.id };
    };
    const setStatus = async (client, id, status) => {
        await client.get('/vendors');
        return client.post(`/vendors/${id}/status`, { status });
    };
    const ask = async (title) => {
        await pat.get('/decisions');
        await pat.post('/decisions', { title, details: '', due_date: '', on_approve_template_id: '' });
        return (await one('SELECT id FROM decisions WHERE title = $1;', [title])).id;
    };
    const answer = async (id, status = 'approved', comment = '') => {
        await cora.get('/decisions');
        return cora.post(`/decisions/${id}/answer`, { status, comment });
    };
    const runs = (status) =>
        q('SELECT * FROM automation_runs WHERE status = $1;', [status]).then((result) => result.rows);

    before(async () => {
        app = await startTestApp();
        pat = await registerPlanner(app.baseUrl, 'Pat', 'pat@example.com');
        quinn = await registerPlanner(app.baseUrl, 'Quinn', 'quinn@example.com');
        await pat.get('/planner');
        await pat.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: WEDDING_DATE });
        weddingId = (await one(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).id;
        await pat.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });

        // The couple joins as a client through an invite.
        const tokensOn = async () =>
            new Set([...(await pat.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]));
        const known = await tokensOn();
        await pat.post('/settings/invites', { email: '', role: 'client' });
        const token = [...(await tokensOn())].find((t) => !known.has(t));
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await cora.get(`/invite/${token}`);
        await cora.post(`/invite/${token}/accept`);

        photoTemplate = await saveTemplate('pat@example.com', 'Photography tasks', PHOTO_ITEMS);
        venueTemplate = await saveTemplate('pat@example.com', 'Venue follow-up', VENUE_ITEMS);
        quinnTemplate = await saveTemplate('quinn@example.com', 'Quinn private list', PHOTO_ITEMS);
    });
    after(() => app?.close());

    it('a planner adds, lists, edits, turns off and deletes their own automations', async () => {
        await clear();
        const page = (await pat.get('/automations')).body;
        assert.match(page, /Photography tasks/, 'their checklist templates are offered');
        assert.doesNotMatch(page, /Quinn private list/, "another planner's templates are not offered");

        const added = await addRule(pat, { name: 'Photographer booked', category: 'Photographer' });
        assert.equal(added.location, '/automations');
        const id = await ruleId('Photographer booked');
        const list = textOf((await pat.get('/automations')).body);
        assert.match(list, /When a Photographer vendor is booked, add “Photography tasks”/);
        assert.match(list, /Automation “Photographer booked” added\./);

        await pat.get(`/automations/${id}`);
        const edited = await pat.post(`/automations/${id}/edit`, {
            name: 'Venue approved',
            trigger: 'decision_approved',
            category: 'Photographer', // ignored for a decision rule
            title_contains: 'venue',
            template_id: venueTemplate
        });
        assert.equal(edited.location, '/automations');
        assert.deepEqual(
            await one('SELECT name, trigger, filter_value, template_id FROM automations WHERE id = $1;', [id]),
            { name: 'Venue approved', trigger: 'decision_approved', filter_value: 'venue', template_id: venueTemplate }
        );

        await pat.post(`/automations/${id}/toggle`, { enabled: 'off' });
        assert.equal((await one('SELECT enabled FROM automations WHERE id = $1;', [id])).enabled, false);
        assert.match(textOf((await pat.get('/automations')).body), /“Venue approved” is off\./);
        await pat.post(`/automations/${id}/toggle`, { enabled: 'on' });
        assert.equal((await one('SELECT enabled FROM automations WHERE id = $1;', [id])).enabled, true);

        await pat.post(`/automations/${id}/delete`, {});
        assert.equal(await ruleId('Venue approved'), undefined);
    });

    it('refuses a missing or foreign template, an unknown trigger and an unknown category', async () => {
        await clear();
        const cases = [
            { template_id: '' },
            { template_id: quinnTemplate },
            { trigger: 'payment_due' },
            { category: 'Astrologer' },
            { name: 'x'.repeat(121) }
        ];
        for (const fields of cases) {
            const response = await addRule(pat, { name: 'Refused', ...fields });
            assert.equal(response.status, 400, JSON.stringify(fields));
            assert.doesNotMatch(response.body, /field\.[a-z_]+/, 'errors name the field in words');
        }
        assert.equal((await one('SELECT count(*)::int AS n FROM automations;')).n, 0, 'nothing saved');
    });

    it('names a rule left without a name after what starts it and its template (REQ-105)', async () => {
        const cases = [
            [{ category: 'Photographer' }, 'Photographer: Photography tasks'],
            [{ category: '', title_contains: 'ignored' }, 'A vendor is booked: Photography tasks'],
            [
                { trigger: 'decision_approved', title_contains: 'venue', template_id: venueTemplate },
                'venue: Venue follow-up'
            ],
            [{ trigger: 'decision_approved', template_id: venueTemplate }, 'A decision is approved: Venue follow-up']
        ];
        for (const [fields, name] of cases) {
            await clear();
            const added = await addRule(pat, { name: '   ', ...fields });
            assert.equal(added.location, '/automations', JSON.stringify(fields));
            assert.deepEqual((await q('SELECT name FROM automations;')).rows, [{ name }]);
        }

        // The edit form does the same when the name is cleared.
        const id = await ruleId('A decision is approved: Venue follow-up');
        await pat.get(`/automations/${id}`);
        await pat.post(`/automations/${id}/edit`, {
            name: '',
            trigger: 'vendor_booked',
            category: 'Florist',
            template_id: photoTemplate
        });
        assert.equal(
            (await one('SELECT name FROM automations WHERE id = $1;', [id])).name,
            'Florist: Photography tasks'
        );

        // A long title filter and template name are cut to what a name may hold.
        await clear();
        await addRule(pat, { name: '', trigger: 'decision_approved', title_contains: 'v'.repeat(120) });
        assert.equal((await one('SELECT name FROM automations;')).name, 'v'.repeat(120));
    });

    it('the form marks each filter with its trigger, and keeps hint and error on a refused name', async () => {
        await clear();
        const refused = (await addRule(pat, { name: 'x'.repeat(121) })).body;
        assert.match(refused, /data-for-trigger="vendor_booked">\s*<label for="new-automation-category"/);
        assert.match(refused, /data-for-trigger="decision_approved">\s*<label for="new-automation-title_contains"/);
        assert.doesNotMatch(refused, /data-for-trigger="[a-z_]+"[^>]*hidden/, 'both show without JavaScript');
        const [nameInput] = refused.match(/<input[^>]*id="new-automation-name"[^>]*>/);
        assert.match(nameInput, /aria-describedby="new-automation-name-hint automation-errors"/);
        assert.match(nameInput, /data-suggest-name="\{what\}: \{template\}"/);
        assert.doesNotMatch(nameInput, /required/);
    });

    it('another planner cannot see, change or delete the rules, and their rules never run here', async () => {
        await clear();
        await addRule(pat, { name: 'Pat rule' });
        const id = await ruleId('Pat rule');
        assert.equal((await quinn.get(`/automations/${id}`)).status, 404);
        assert.equal(
            (
                await quinn.post(`/automations/${id}/edit`, {
                    name: 'Taken',
                    trigger: 'vendor_booked',
                    template_id: quinnTemplate
                })
            ).status,
            404
        );
        assert.equal((await quinn.post(`/automations/${id}/toggle`, { enabled: 'off' })).status, 404);
        assert.equal((await quinn.post(`/automations/${id}/delete`, {})).status, 404);
        assert.doesNotMatch((await quinn.get('/automations')).body, /Pat rule/);
        assert.deepEqual(await one('SELECT name, enabled FROM automations WHERE id = $1;', [id]), {
            name: 'Pat rule',
            enabled: true
        });

        // Quinn's own rule does not reach a wedding Quinn is not in.
        await q('DELETE FROM automations;');
        await addRule(quinn, { name: 'Quinn rule', template_id: quinnTemplate });
        await addVendor(pat, 'Lens & Light', 'Photographer', 'Booked');
        assert.deepEqual(await tasks(), []);
    });

    it('the couple, a couple account and signed-out visitors cannot open the page', async () => {
        assert.notEqual((await cora.get('/automations')).status, 200);
        const couple = await registeredClient(app.baseUrl, 'Dana', 'dana@example.com');
        assert.notEqual((await couple.get('/automations')).status, 200);
        const anonymous = new TestClient(app.baseUrl);
        assert.equal((await anonymous.get('/automations')).status, 302);
    });

    it('booking a vendor of the chosen category adds the tasks once, and other categories add nothing', async () => {
        await clear();
        await addRule(pat, { name: 'Photographer booked', category: 'Photographer' });
        await addVendor(pat, 'Bloom', 'Florist', 'Booked');
        assert.deepEqual(await tasks(), [], 'a florist does not match');

        const { id } = await addVendor(pat, 'Lens & Light', 'Photographer');
        assert.deepEqual(await tasks(), [], 'not booked yet');
        await setStatus(pat, id, 'Booked');
        assert.deepEqual(await tasks(), ['Confirm the second shooter 2031-05-31', 'Send the shot list 2031-05-15']);
        assert.match(textOf((await pat.get('/vendors')).body), /Lens &amp; Light is booked: 5 tasks were added/);

        // Unbook, delete the tasks and book again: the rule already ran for this vendor.
        await setStatus(pat, id, 'Contacted');
        await q('DELETE FROM checklist_tasks WHERE wedding_id = $1 AND text = ANY($2);', [weddingId, TEMPLATE_TEXTS]);
        await setStatus(pat, id, 'Booked');
        assert.deepEqual(await tasks(), []);
        assert.equal((await runs('done')).length, 1);

        const history = textOf((await pat.get('/automations')).body);
        assert.match(history, /Photographer booked · Cora &amp; Ben 2 tasks added · Lens &amp; Light/);
    });

    it('a rule that is off, or whose template was deleted, does not run', async () => {
        await clear();
        await addRule(pat, { name: 'Off rule' });
        await pat.post(`/automations/${await ruleId('Off rule')}/toggle`, { enabled: 'off' });
        await addVendor(pat, 'Snap', 'Photographer', 'Booked');
        assert.deepEqual(await tasks(), []);

        const doomed = await saveTemplate('pat@example.com', 'Soon deleted', PHOTO_ITEMS);
        await addRule(pat, { name: 'Doomed rule', template_id: doomed });
        await pat.get('/templates');
        await pat.post(`/templates/${doomed}/delete`, {});
        assert.equal(await ruleId('Doomed rule'), undefined, 'the rule goes with its template');
        await addVendor(pat, 'Snap Two', 'Photographer', 'Booked');
        assert.deepEqual(await tasks(), []);
    });

    it('an approved decision whose title matches adds the tasks, case aside; others add nothing', async () => {
        await clear();
        await addRule(pat, {
            name: 'Venue approved',
            trigger: 'decision_approved',
            title_contains: 'VENUE',
            template_id: venueTemplate
        });
        const music = await ask('Choose the band');
        await answer(music);
        assert.deepEqual(await tasks(), [], 'title does not match');

        const venue = await ask('Pick the venue');
        await answer(venue, 'changes_requested', 'Somewhere bigger');
        assert.deepEqual(await tasks(), [], 'sent back is not approved');
        assert.equal((await answer(venue)).status, 302);
        assert.deepEqual(await tasks(), ['Walk the venue with the couple 2031-04-15']);
        assert.match(textOf((await cora.get('/decisions')).body), /Approved “Pick the venue”|approved/i);

        await pat.get('/decisions');
        await pat.post(`/decisions/${venue}/reopen`, {});
        await q('DELETE FROM checklist_tasks WHERE wedding_id = $1;', [weddingId]);
        await answer(venue);
        assert.deepEqual(await tasks(), [], 'reopening and approving again adds nothing');
    });

    it('a failing rule is recorded and never undoes the booking; it can run later', async () => {
        await clear();
        const boom = await saveTemplate('pat@example.com', 'Boom list', [{ text: 'Boom task', category: 'Boom' }]);
        await addRule(pat, { name: 'Boom rule', template_id: boom });
        await q(`CREATE FUNCTION fail_boom_insert() RETURNS trigger LANGUAGE plpgsql AS
                 $$ BEGIN IF NEW.text = 'Boom task' THEN RAISE EXCEPTION 'test failure'; END IF; RETURN NEW; END $$;`);
        await q(`CREATE TRIGGER fail_boom_insert BEFORE INSERT ON checklist_tasks
                 FOR EACH ROW EXECUTE FUNCTION fail_boom_insert();`);
        let id;
        try {
            const added = await addVendor(pat, 'Flash', 'Photographer', 'Booked');
            id = added.id;
            assert.equal(added.response.status, 302, 'the vendor is saved');
        } finally {
            await q('DROP TRIGGER fail_boom_insert ON checklist_tasks; DROP FUNCTION fail_boom_insert();');
        }
        assert.equal((await one('SELECT status FROM vendors WHERE id = $1;', [id])).status, 'Booked');
        assert.equal((await runs('failed')).length, 1);
        assert.equal((await runs('done')).length, 0);
        const vendors = textOf((await pat.get('/vendors')).body);
        assert.match(vendors, /“Flash” was saved, but one of your automations could not add its tasks/);
        assert.match(textOf((await pat.get('/automations')).body), /Boom rule · Cora &amp; Ben Could not run/);

        await setStatus(pat, id, 'Contacted');
        await setStatus(pat, id, 'Booked');
        assert.deepEqual(await tasks(), ['Boom task null'], 'a failed run does not stop a later one');
    });

    it('nothing runs once the wedding day has passed', async () => {
        await clear();
        await addRule(pat, { name: 'Late rule' });
        await q(`UPDATE weddings SET wedding_date = '2020-01-01' WHERE id = $1;`, [weddingId]);
        try {
            await addVendor(pat, 'Too late', 'Photographer', 'Booked');
            assert.deepEqual(await tasks(), []);
        } finally {
            await q('UPDATE weddings SET wedding_date = $2 WHERE id = $1;', [weddingId, WEDDING_DATE]);
        }
    });

    it(`a planner can have at most ${AUTOMATION_LIMIT} automations`, async () => {
        await clear();
        await q(
            `INSERT INTO automations (user_id, name, trigger, template_id)
             SELECT u.id, 'Rule ' || n, 'vendor_booked', $1 FROM users u, generate_series(1, $2) n
             WHERE u.email = 'pat@example.com';`,
            [photoTemplate, AUTOMATION_LIMIT]
        );
        assert.match(textOf((await pat.get('/automations')).body), /the most you can have/);
        const refused = await addRule(pat, { name: 'One too many' });
        assert.equal(refused.status, 400);
        assert.equal(await ruleId('One too many'), undefined);
    });

    it('Solo planners cannot reach their rules, which do not run; a lapsed plan can only read', async () => {
        await clear();
        await addRule(pat, { name: 'Plan rule' });
        await pat.get('/automations'); // shows the "added" message, which names the rule
        Object.assign(process.env, STRIPE_ENV);
        try {
            await q(
                `UPDATE users SET plan = 'solo', subscription_status = 'active', trial_ends_at = NOW() - INTERVAL '1 day'
                 WHERE email = 'pat@example.com';`
            );
            const id = await ruleId('Plan rule');
            const page = await pat.get('/automations');
            assert.equal(page.status, 200, 'the page opens, with what already runs by itself (REQ-113)');
            assert.doesNotMatch(page.body, /Plan rule/, 'a rule that no longer runs is not listed as on');
            assert.equal((await pat.get(`/automations/${id}`)).location, '/billing');
            const writes = [
                ['/automations', { name: 'Solo rule', trigger: 'vendor_booked', template_id: photoTemplate }],
                [`/automations/${id}/edit`, { name: 'Changed', trigger: 'vendor_booked', template_id: photoTemplate }],
                [`/automations/${id}/toggle`, { enabled: 'off' }],
                [`/automations/${id}/delete`, {}]
            ];
            for (const [path, body] of writes) assert.equal((await pat.post(path, body)).location, '/billing', path);
            const { rows } = await q('SELECT name, enabled FROM automations;');
            assert.deepEqual(rows, [{ name: 'Plan rule', enabled: true }], 'nothing was added, changed or deleted');
            assert.match(textOf((await pat.get('/billing')).body), /Automations are part of Professional and Agency\./);
            await addVendor(pat, 'Solo snap', 'Photographer', 'Booked');
            assert.deepEqual(await tasks(), [], "a Solo planner's rule does not run");

            await q(
                `UPDATE users SET plan = 'professional', subscription_status = 'canceled' WHERE email = 'pat@example.com';`
            );
            assert.match((await pat.get('/automations')).body, /Plan rule/, 'a lapsed planner can still read');
            const refused = await pat.post(`/automations/${await ruleId('Plan rule')}/toggle`, { enabled: 'off' });
            assert.equal(refused.location, '/billing');
            assert.equal((await one(`SELECT enabled FROM automations WHERE name = 'Plan rule';`)).enabled, true);
        } finally {
            for (const key of Object.keys(STRIPE_ENV)) delete process.env[key];
            await q(
                `UPDATE users SET plan = NULL, subscription_status = NULL, trial_ends_at = NOW() + INTERVAL '14 days'
                 WHERE email = 'pat@example.com';`
            );
        }
    });

    it('a couple’s own wedding never runs a planner’s rules', async () => {
        await clear();
        // Pat is an editor of a couple's own wedding (not planner-managed).
        const dana = await registeredClient(app.baseUrl, 'Dana Own', 'dana-own@example.com');
        await dana.get('/settings');
        const known = new Set(
            [...(await dana.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1])
        );
        await dana.post('/settings/invites', { email: '', role: 'editor' });
        const token = [
            ...new Set([...(await dana.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]))
        ].find((t) => !known.has(t));
        await pat.get(`/invite/${token}`);
        await pat.post(`/invite/${token}/accept`);
        const ownWedding = (
            await one(
                `SELECT w.id FROM weddings w JOIN wedding_members wm ON wm.wedding_id = w.id
                 JOIN users u ON u.id = wm.user_id WHERE u.email = 'dana-own@example.com' AND wm.role = 'owner';`
            )
        ).id;
        await addRule(pat, { name: 'Everywhere rule' });
        await pat.post('/wedding/switch', { wedding_id: ownWedding, return_to: '/' });
        try {
            await addVendor(pat, 'Own snap', 'Photographer', 'Booked');
            const added = await one(
                'SELECT count(*)::int AS n FROM checklist_tasks WHERE wedding_id = $1 AND text = ANY($2);',
                [ownWedding, TEMPLATE_TEXTS]
            );
            assert.equal(added.n, 0);
        } finally {
            await pat.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        }
    });

    it('the page reads in Spanish, French and Portuguese', async () => {
        await clear();
        await addRule(pat, { name: 'Lingo', category: 'Photographer' });
        const expected = { es: /Tus automatizaciones/, fr: /Vos automatisations/, pt: /Suas automações/ };
        try {
            for (const [language, pattern] of Object.entries(expected)) {
                await q(`UPDATE users SET language = $1 WHERE email = 'pat@example.com';`, [language]);
                const body = textOf((await pat.get('/automations')).body);
                assert.match(body, pattern, language);
                assert.doesNotMatch(body, /automations\.[a-zA-Z]/, `${language}: no raw keys`);
            }
        } finally {
            await q(`UPDATE users SET language = 'en' WHERE email = 'pat@example.com';`);
        }
    });
});
