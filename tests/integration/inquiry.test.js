import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, realFetch, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { formToken } from '../../src/utils/form-token.js';
import { todayIso } from '../../src/utils/today.js';

const PASSWORD = 'correct horse battery';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

const registerPlanner = async (baseUrl, name, email, businessName = '') => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', {
        as: 'planner',
        name,
        email,
        business_name: businessName,
        password: PASSWORD,
        confirm_password: PASSWORD
    });
    return client;
};

/** The planner's inquiry link path, read from /leads. */
const formPathOf = async (planner) => {
    const match = (await planner.get('/leads')).body.match(/https?:\/\/[^"<\s]+(\/inquire\/[A-Za-z0-9_-]+)/);
    return match?.[1] ?? null;
};

describe('public inquiry form: couples ask a planner, and a lead appears', { skip: skipWithoutDb }, () => {
    let app;
    let pia; // planner
    let cora; // a couple, not a planner
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const leadNamed = (name) => one(`SELECT * FROM leads WHERE name = $1;`, [name]);

    const inquiry = (fields) => ({
        name: 'Sam & Alex',
        email: 'sam@example.com',
        phone: '',
        wedding_date: '',
        guests: '',
        budget: '',
        message: '',
        fp_extra: '',
        ...fields
    });

    before(async () => {
        app = await startTestApp();
        pia = await registerPlanner(app.baseUrl, 'Pia', 'pia@example.com', 'Pia Plans Weddings');
        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
    });
    after(() => app?.close());

    it('the form is off until the planner turns it on', async () => {
        assert.equal(await formPathOf(pia), null);
        const on = await pia.post('/leads/form', { action: 'on' });
        assert.equal(on.location, '/leads');
        assert.match(await formPathOf(pia), /^\/inquire\//);
    });

    it('a visitor sends an inquiry; it becomes a lead due today, marked as from the form', async () => {
        const path = await formPathOf(pia);
        const visitor = new TestClient(app.baseUrl);
        const page = await visitor.get(path);
        assert.equal(page.status, 200);
        assert.match(textOf(page.body), /Pia Plans Weddings/);
        assert.match(page.headers.get('x-robots-tag') ?? '', /noindex/);

        const sent = await visitor.post(
            path,
            inquiry({
                email: 'Sam@Example.com',
                phone: '555 0100',
                wedding_date: '2027-09-18',
                guests: '120',
                budget: '35000',
                message: 'Barn venue, outdoor ceremony'
            })
        );
        assert.equal(sent.status, 302);
        assert.equal(sent.location, `${path}?sent=1`);
        assert.match(textOf((await visitor.get(sent.location)).body), /Thank you/);

        const lead = await leadNamed('Sam & Alex');
        assert.equal(lead.stage, 'inquiry');
        assert.equal(lead.via_form, true);
        assert.equal(lead.email, 'sam@example.com');
        assert.equal(lead.guests, 120);
        assert.equal(lead.notes, 'Barn venue, outdoor ceremony');
        assert.equal((await one(`SELECT to_char($1::date, 'YYYY-MM-DD') AS d;`, [lead.follow_up_on])).d, todayIso());

        const board = (await pia.get('/leads')).body;
        const at = board.lastIndexOf('>Sam &amp; Alex</a>');
        const card = board.slice(board.lastIndexOf('<li', at), board.indexOf('</li>', at));
        assert.match(card, /lead--due/);
        assert.match(textOf(card), /From your inquiry form/);
    });

    it('wrong values are shown again with what was typed', async () => {
        const visitor = new TestClient(app.baseUrl);
        const path = await formPathOf(pia);
        await visitor.get(path);
        const response = await visitor.post(path, inquiry({ name: '', email: 'nope', guests: 'lots' }));
        assert.equal(response.status, 400);
        for (const field of ['name', 'email', 'guests']) {
            assert.match(response.body, new RegExp(`id="inquiry-${field}"[^>]*aria-invalid="true"`), field);
        }
        assert.match(response.body, /value="nope"/);
        // The summary names the fields as their labels do, never by an internal key.
        const summary = textOf(response.body.slice(response.body.indexOf('form-errors')));
        assert.match(summary, /Your names:/);
        assert.match(summary, /Guests:/);
        assert.doesNotMatch(response.body, /field\.\w+:/);
        const missing = await visitor.post(path, inquiry({ name: 'No email', email: '' }));
        assert.equal(missing.status, 400);
        assert.equal(await leadNamed('No email'), undefined);
    });

    it('a bot that fills the hidden field is thanked, and nothing is saved', async () => {
        const visitor = new TestClient(app.baseUrl);
        const path = await formPathOf(pia);
        await visitor.get(path);
        const form = (await visitor.get(path)).body;
        // A name that autofill has no reason to fill in for a real couple (it was "website").
        assert.match(
            form,
            /<input type="text" id="inquiry-extra" name="fp_extra" tabindex="-1" autocomplete="off" value="">/
        );
        assert.doesNotMatch(form, /name="website"/);
        const response = await visitor.post(path, inquiry({ name: 'Spam bot', fp_extra: 'http://spam.example' }));
        assert.equal(response.location, `${path}?sent=1`);
        assert.equal(await leadNamed('Spam bot'), undefined);
    });

    it('a planner takes only so many form inquiries a day', async () => {
        const path = await formPathOf(pia);
        const { id: userId } = await one(`SELECT id FROM users WHERE email = 'pia@example.com';`);
        await q(
            `INSERT INTO leads (user_id, name, via_form) SELECT $1, 'Flood ' || n, true FROM generate_series(1, 50) n;`,
            [userId]
        );
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(path);
        const response = await visitor.post(path, inquiry({ name: 'One too many' }));
        assert.equal(response.status, 429);
        assert.equal(await leadNamed('One too many'), undefined);
        // The planner can see that the form is full for today.
        assert.match(textOf((await pia.get('/leads')).body), /reached today’s limit/);
        await q(`DELETE FROM leads WHERE name LIKE 'Flood %';`);
    });

    it('a double click on Send makes one lead and one email-worthy inquiry, not two (CLD-027)', async () => {
        const path = await formPathOf(pia);
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(path);
        const fields = inquiry({ name: 'Double clickers', message: 'Hello twice' });
        const [first, second] = await Promise.all([visitor.post(path, fields), visitor.post(path, fields)]);
        assert.equal(first.location, `${path}?sent=1`);
        assert.equal(second.location, `${path}?sent=1`);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM leads WHERE name = 'Double clickers';`)).n, 1);
        // A different message from the same couple is a new inquiry.
        await visitor.post(path, inquiry({ name: 'Double clickers', message: 'One more thing' }));
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM leads WHERE name = 'Double clickers';`)).n, 2);
        await q(`DELETE FROM leads WHERE name = 'Double clickers';`);
    });

    it('inquiries sent at the same moment cannot pass the daily limit (CLD-027)', async () => {
        const path = await formPathOf(pia);
        const { id: userId } = await one(`SELECT id FROM users WHERE email = 'pia@example.com';`);
        const { n: already } = await one(
            `SELECT COUNT(*)::int AS n FROM leads WHERE user_id = $1 AND via_form AND created_at > NOW() - INTERVAL '1 day';`,
            [userId]
        );
        await q(
            `INSERT INTO leads (user_id, name, via_form) SELECT $1, 'Flood ' || n, true FROM generate_series(1, $2::int) n;`,
            [userId, 49 - already]
        );
        const visitors = await Promise.all(
            Array.from({ length: 5 }, async () => {
                const visitor = new TestClient(app.baseUrl);
                await visitor.get(path);
                return visitor;
            })
        );
        const responses = await Promise.all(
            visitors.map((visitor, i) =>
                visitor.post(path, inquiry({ name: `Racer ${i}`, email: `racer${i}@example.com` }))
            )
        );
        assert.equal(responses.filter((response) => response.status === 302).length, 1, 'one gets the last place');
        assert.equal(responses.filter((response) => response.status === 429).length, 4);
        assert.equal((await one(`SELECT COUNT(*)::int AS n FROM leads WHERE name LIKE 'Racer %';`)).n, 1);
        await q(`DELETE FROM leads WHERE name LIKE 'Flood %' OR name LIKE 'Racer %';`);
    });

    it('a couple whose session expired gets the form back with what they wrote', async () => {
        const path = await formPathOf(pia);
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(path);
        const stale = await visitor.post(path, {
            ...inquiry({ name: 'Late pair', message: 'Long story' }),
            _csrf: 'stale'
        });
        assert.equal(stale.status, 403);
        assert.match(stale.body, /value="Late pair"/);
        assert.match(stale.body, />Long story<\/textarea>/);
        assert.match(textOf(stale.body), /send it again/);
        assert.equal(await leadNamed('Late pair'), undefined);
        // The page they got back carries a fresh token, so sending again works.
        assert.equal((await visitor.post(path, inquiry({ name: 'Late pair' }))).location, `${path}?sent=1`);
        assert.ok(await leadNamed('Late pair'));
    });

    it('a planner with no name set never has their email shown', async () => {
        await q(`UPDATE users SET business_name = NULL, display_name = NULL WHERE email = 'pia@example.com';`);
        const page = (await new TestClient(app.baseUrl).get(await formPathOf(pia))).body;
        await q(
            `UPDATE users SET business_name = 'Pia Plans Weddings', display_name = 'Pia' WHERE email = 'pia@example.com';`
        );
        assert.doesNotMatch(page, /pia@example\.com/);
        assert.match(textOf(page), /your planner/);
    });

    it('turning the form off and on again keeps its link', async () => {
        const path = await formPathOf(pia);
        await pia.post('/leads/form', { action: 'off' });
        assert.equal((await new TestClient(app.baseUrl).get(path)).status, 404);
        await pia.post('/leads/form', { action: 'on' });
        assert.equal(await formPathOf(pia), path);
        // A second "Turn on" (a stale tab) keeps it too.
        await pia.post('/leads/form', { action: 'on' });
        assert.equal(await formPathOf(pia), path);
    });

    it('a new link replaces the old one, and turning it off closes the form', async () => {
        const old = await formPathOf(pia);
        await pia.post('/leads/form', { action: 'new' });
        const fresh = await formPathOf(pia);
        assert.notEqual(fresh, old);
        const visitor = new TestClient(app.baseUrl);
        assert.equal((await visitor.get(old)).status, 404);
        assert.equal((await visitor.get(fresh)).status, 200);

        await pia.post('/leads/form', { action: 'off' });
        assert.equal(await formPathOf(pia), null);
        assert.equal((await visitor.get(fresh)).status, 404);
        assert.equal((await visitor.get('/inquire/not a key')).status, 404);
    });

    it('an inquiry sent to a link replaced while typing is shown back, not lost (CLD-027)', async () => {
        await pia.post('/leads/form', { action: 'on' });
        const old = await formPathOf(pia);
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(old);
        await pia.post('/leads/form', { action: 'new' });
        const response = await visitor.post(old, inquiry({ name: 'Slow typists', message: 'We love barns' }));
        assert.equal(response.status, 404);
        assert.match(response.headers.get('x-robots-tag') ?? '', /noindex/);
        assert.match(textOf(response.body), /Your inquiry wasn’t sent/);
        assert.match(response.body, /Slow typists/);
        assert.match(response.body, /<textarea id="inquiry-gone-message" rows="6" readonly>We love barns<\/textarea>/);
        assert.doesNotMatch(response.body, /Pia Plans Weddings/, 'says nothing about whose form it was');
        assert.equal(await leadNamed('Slow typists'), undefined);
        // Nothing typed, a bot's post, or a key of the wrong shape: the plain not-found page.
        assert.doesNotMatch((await visitor.post(old, {})).body, /inquiry-gone/);
        assert.doesNotMatch((await visitor.post(old, inquiry({ fp_extra: 'x' }))).body, /inquiry-gone/);
        assert.equal((await visitor.post('/inquire/short', inquiry())).status, 404);
    });

    it("a signed-in couple can open and send a planner's form like anyone else", async () => {
        const path = await formPathOf(pia);
        assert.equal((await cora.get(path)).status, 200);
        assert.equal((await cora.post(path, inquiry({ name: 'Cora asks' }))).location, `${path}?sent=1`);
        assert.ok(await leadNamed('Cora asks'));
    });

    it('per address, only inquiries that went through count, and each form counts on its own (CLD-027)', async () => {
        const path = await formPathOf(pia);
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(path);
        // Wrong entries are not counted: a couple fixing typos is never locked out.
        for (let i = 0; i < 35; i += 1) {
            assert.equal((await visitor.post(path, inquiry({ email: 'nope' }))).status, 400);
        }
        const { id: userId } = await one(`SELECT id FROM users WHERE email = 'pia@example.com';`);
        await q(`DELETE FROM leads WHERE user_id = $1;`, [userId]);
        let last;
        for (let i = 0; i < 31; i += 1) last = await visitor.post(path, inquiry({ name: `Fair couple ${i}` }));
        assert.equal(last.status, 429);
        assert.match(textOf(last.body), /Too many inquiries from this address/);
        // Another planner's form on the same Wi-Fi still takes inquiries.
        const quin = await registerPlanner(app.baseUrl, 'Quin', 'quin@example.com', 'Quin Events');
        await quin.get('/leads');
        await quin.post('/leads/form', { action: 'on' });
        const other = await formPathOf(quin);
        await visitor.get(other);
        assert.equal((await visitor.post(other, inquiry({ name: 'Elsewhere' }))).location, `${other}?sent=1`);
    });

    it('the form can sit in the planner’s own website: only its embed page may be framed, and it works without cookies (CLD-026)', async () => {
        // A new link, so the earlier tests' sends from this address don't count against it.
        await pia.post('/leads/form', { action: 'new' });
        const path = await formPathOf(pia);
        const embed = `${path}/embed`;
        const leads = (await pia.get('/leads')).body;
        assert.match(leads, new RegExp(`&lt;iframe src=&#34;https?://[^&]+${embed}&#34;`));

        // Framing: the embed page may be framed by any site; the full page and the rest of the app may not.
        const framed = await realFetch(`${app.baseUrl}${embed}`);
        assert.equal(framed.status, 200);
        assert.equal(framed.headers.get('x-frame-options'), null);
        assert.match(framed.headers.get('content-security-policy'), /frame-ancestors \*/);
        const html = await framed.text();
        assert.doesNotMatch(html, /class="site-footer"|action="\/language"/, 'no site footer or language form');
        for (const other of [path, '/login', '/']) {
            const response = await realFetch(`${app.baseUrl}${other}`, { redirect: 'manual' });
            assert.equal(response.headers.get('x-frame-options'), 'SAMEORIGIN', other);
            assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'self'/, other);
        }

        // A browser inside another site's page sends no cookie: the signed token is enough.
        const token = html.match(/name="_form_token" value="([^"]+)"/)[1];
        const send = (fields) =>
            realFetch(`${app.baseUrl}${embed}`, {
                method: 'POST',
                redirect: 'manual',
                headers: { 'content-type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams(fields)
            });
        const sent = await send({
            ...inquiry({ name: 'Framed pair', email: 'framed@example.com' }),
            _form_token: token
        });
        assert.equal(sent.status, 302);
        assert.equal(sent.headers.get('location'), `${embed}?sent=1`);
        assert.ok((await leadNamed('Framed pair')).via_form);
        assert.match(textOf(await (await realFetch(`${app.baseUrl}${embed}?sent=1`)).text()), /Thank you/i);

        // No token, a made-up one, an old one, or one for another planner's form: nothing is saved,
        // and the couple gets the form back with what they wrote.
        const other = formToken('inquiry-embed:someone-else');
        const old = formToken(`inquiry-embed:${path.split('/').pop()}`, Date.now() - 7 * 60 * 60 * 1000);
        for (const [label, bad] of [
            ['none', null],
            ['made up', '123.abc'],
            ['old', old],
            ['other form', other]
        ]) {
            const fields = inquiry({ name: `Refused ${label}` });
            if (bad) fields._form_token = bad;
            const refused = await send(fields);
            assert.equal(refused.status, 403, label);
            assert.match(await refused.text(), new RegExp(`value="Refused ${label}"`));
            assert.equal(await leadNamed(`Refused ${label}`), undefined, label);
        }
        // The session's CSRF token does not stand in for the signed one.
        const visitor = new TestClient(app.baseUrl);
        await visitor.get(path);
        assert.equal((await visitor.post(embed, inquiry({ name: 'Session only' }))).status, 403);
        assert.equal(await leadNamed('Session only'), undefined);
        await q(`DELETE FROM leads WHERE name = 'Framed pair';`);
    });

    it('the planner picks which questions the form asks; name and email always stay (CLD-026)', async () => {
        await pia.post('/leads/form', { action: 'new' });
        const path = await formPathOf(pia);
        const picker = (await pia.get('/leads')).body;
        for (const field of ['phone', 'wedding_date', 'guests', 'budget', 'message']) {
            assert.match(picker, new RegExp(`name="ask_${field}" value="on" checked`), field);
        }

        // Keep only the date and the message; a made-up field in the post is ignored.
        const saved = await pia.post('/leads/form/fields', {
            ask_wedding_date: 'on',
            ask_message: 'on',
            ask_password: 'on'
        });
        assert.equal(saved.location, '/leads');
        const stored = (await one(`SELECT inquiry_fields FROM users WHERE email = 'pia@example.com';`)).inquiry_fields;
        assert.deepEqual(stored, ['wedding_date', 'message']);
        assert.match((await pia.get('/leads')).body, /name="ask_phone" value="on" >/);

        const visitor = new TestClient(app.baseUrl);
        for (const page of [path, `${path}/embed`]) {
            const html = (await visitor.get(page)).body;
            assert.match(html, /name="name"/, page);
            assert.match(html, /name="email"/, page);
            assert.match(html, /name="wedding_date"/, page);
            assert.match(html, /name="message"/, page);
            assert.doesNotMatch(html, /name="(phone|guests|budget)"/, page);
        }

        // Answers to questions the form no longer asks are dropped, even wrong ones.
        const sent = await visitor.post(
            path,
            inquiry({
                name: 'Picked pair',
                email: 'picked@example.com',
                phone: '555 0199',
                guests: 'lots',
                budget: '9000',
                wedding_date: '2028-05-06',
                message: 'Garden party'
            })
        );
        assert.equal(sent.location, `${path}?sent=1`);
        const lead = await leadNamed('Picked pair');
        assert.equal(lead.phone, null);
        assert.equal(lead.guests, null);
        assert.equal(lead.budget, null);
        assert.equal(lead.notes, 'Garden party');
        // Name and email are still required.
        assert.equal((await visitor.post(path, inquiry({ name: '', email: '' }))).status, 400);

        // Unticking everything still leaves a working form with name and email.
        await pia.post('/leads/form/fields', {});
        const bare = (await visitor.get(path)).body;
        assert.match(bare, /name="email"/);
        assert.doesNotMatch(bare, /name="(phone|wedding_date|guests|budget|message)"/);
        await pia.post('/leads/form/fields', {
            ask_phone: 'on',
            ask_wedding_date: 'on',
            ask_guests: 'on',
            ask_budget: 'on',
            ask_message: 'on'
        });
        await q(`DELETE FROM leads WHERE name = 'Picked pair';`);
    });

    it('only a planner with leads chooses the questions (CLD-026)', async () => {
        await cora.get('/');
        assert.equal((await cora.post('/leads/form/fields', { ask_phone: 'on' })).status, 404);
    });

    it('only planners have an inquiry form', async () => {
        await cora.get('/');
        assert.equal((await cora.post('/leads/form', { action: 'on' })).status, 404);
    });
});
