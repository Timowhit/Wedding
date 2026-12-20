import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('budget “what if”: try numbers before saving them', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let viewer;
    let outsider;
    let weddingId;
    let venue;
    let catering;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    /** The hidden fields of the "keep" form, as the browser would send them. */
    const keepFields = (html) => {
        const form = html.match(/<form method="post" action="\/budget\/what-if"[\s\S]*?<\/form>/)[0];
        return Object.fromEntries(
            [...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]])
        );
    };
    const planned = async (id) =>
        (await one(`SELECT planned::float AS p FROM budget_categories WHERE id = $1;`, [id])).p;
    const categoryId = async (key) =>
        (await one(`SELECT id FROM budget_categories WHERE wedding_id = $1 AND builtin_key = $2;`, [weddingId, key]))
            .id;

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).wedding_id;
        await ana.get('/budget'); // creates the suggested categories
        venue = await categoryId('Venue');
        catering = await categoryId('Catering');
        await q(
            `UPDATE budget_categories SET planned = 8000 WHERE id = $1;
             UPDATE budget_categories SET planned = 6000 WHERE id = $2;
             INSERT INTO budget_limits (wedding_id, total) VALUES ($3, 20000);
             INSERT INTO budget_items (wedding_id, name, category, amount) VALUES ($3, 'Deposit', 'Venue', 1500);
             INSERT INTO guests (wedding_id, name, rsvp, plus_one) VALUES ($3, 'A', 'Confirmed', 'Partner'), ($3, 'B', 'Pending', ''), ($3, 'C', 'Declined', 'Friend');
             INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $3, id, 'viewer' FROM users WHERE email = 'vik@example.com';`
                .replaceAll('$1', `'${venue}'`)
                .replaceAll('$2', `'${catering}'`)
                .replaceAll('$3', `'${weddingId}'`)
        );
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('the budget links to “what if”, which starts from the saved plans and the guest list', async () => {
        assert.match((await ana.get('/budget')).body, /href="\/budget\/what-if"/);
        const page = await ana.get('/budget/what-if');
        assert.equal(page.status, 200);
        assert.match(page.body, new RegExp(`name="plan_${venue}"[^>]*value="8000"`));
        assert.match(
            page.body,
            /name="guests"[^>]*value="3"/,
            'everyone coming, plus-ones included, except those who declined'
        );
        const text = textOf(page.body);
        assert.match(text, /Planned now \$14,000\.00/);
        assert.match(text, /Total with these numbers \$14,000\.00/);
        assert.match(text, /\$6,000\.00 under your \$20,000\.00 budget/);
        assert.match(text, /Already committed \$1,500\.00/);
    });

    it('changed numbers show a new total and the difference, and nothing is saved', async () => {
        const page = await ana.get(
            `/budget/what-if?plan_${venue}=9500&plan_${catering}=6000&guests=120&per_guest=85.50`
        );
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /120 guests × \$85\.50 \$10,260\.00/);
        assert.match(text, /Total with these numbers \$25,760\.00/);
        assert.match(text, /\$11,760\.00 more than planned now/);
        assert.match(text, /\$5,760\.00 over your \$20,000\.00 budget/);
        assert.equal(await planned(venue), 8000);
    });

    it('a wrong number is shown with its error, keeping what was typed', async () => {
        const page = await ana.get(`/budget/what-if?plan_${venue}=lots&guests=1.5`);
        assert.equal(page.status, 400);
        assert.match(page.body, new RegExp(`name="plan_${venue}"[^>]*value="lots"[^>]*aria-invalid="true"`));
        assert.match(page.body, /name="guests"[^>]*value="1.5"[^>]*aria-invalid="true"/);
    });

    it('a cost per guest without a number of guests is a mistake, not silently left out', async () => {
        const page = await ana.get(`/budget/what-if?guests=&per_guest=85`);
        assert.equal(page.status, 400);
        assert.match(textOf(page.body), /Guests: Enter how many guests, so the cost per guest can be counted\./);
        assert.match(page.body, /name="guests"[^>]*aria-invalid="true"/);
    });

    it('a huge cost per guest is refused, so the total never loses cents', async () => {
        const page = await ana.get(`/budget/what-if?guests=10000&per_guest=9999999999.99`);
        assert.equal(page.status, 400);
        assert.match(textOf(page.body), /Enter a cost per guest up to 100000/);
    });

    it('the guest count is written for the language, and one guest is singular', async () => {
        const many = textOf((await ana.get(`/budget/what-if?guests=1200&per_guest=10`)).body);
        assert.match(many, /1,200 guests × \$10\.00/);
        const one = textOf((await ana.get(`/budget/what-if?guests=1&per_guest=10`)).body);
        assert.match(one, /1 guest × \$10\.00/);
        await q(`UPDATE users SET language = 'es' WHERE email = 'ana@example.com';`);
        try {
            assert.match(
                textOf((await ana.get(`/budget/what-if?guests=1200&per_guest=10`)).body),
                /1\.200 invitados ×/
            );
        } finally {
            await q(`UPDATE users SET language = 'en' WHERE email = 'ana@example.com';`);
        }
    });

    it('keeping with nothing changed says so instead of "saved"', async () => {
        const response = await ana.post('/budget/what-if', {});
        assert.equal(response.location, '/budget');
        const page = textOf((await ana.get('/budget')).body);
        assert.match(page, /Nothing to save: the plans are the same as before\./);
        assert.doesNotMatch(page, /Category plans saved/);
    });

    it('an editor can keep the tried plans; another wedding’s category is ignored', async () => {
        await outsider.get('/budget');
        const foreign = (
            await one(
                `SELECT bc.id FROM budget_categories bc JOIN wedding_members wm ON wm.wedding_id = bc.wedding_id
                 JOIN users u ON u.id = wm.user_id WHERE u.email = 'oli@example.com' AND bc.builtin_key = 'Venue';`
            )
        ).id;
        await ana.get('/budget/what-if');
        const saved = await ana.post('/budget/what-if', {
            [`plan_${venue}`]: '9500',
            [`plan_${catering}`]: '',
            [`plan_${foreign}`]: '1'
        });
        assert.equal(saved.location, '/budget');
        assert.equal(await planned(venue), 9500);
        assert.equal(await planned(catering), null, 'a blank plan clears it');
        assert.equal(await planned(foreign), null);
    });

    it('an invalid plan is not saved at all', async () => {
        await ana.get('/budget/what-if');
        const bad = await ana.post('/budget/what-if', { [`plan_${venue}`]: '100', [`plan_${catering}`]: '-5' });
        assert.equal(bad.status, 400);
        assert.equal(await planned(venue), 9500);
    });

    it('viewers can try numbers but not save them', async () => {
        const page = await viewer.get('/budget/what-if');
        assert.equal(page.status, 200);
        assert.doesNotMatch(page.body, /<form method="post" action="\/budget\/what-if"/);
        await viewer.post('/budget/what-if', { [`plan_${venue}`]: '1' });
        assert.equal(await planned(venue), 9500);
    });

    it('the cost per guest can stand in for a category’s plan instead of adding to it', async () => {
        await q(`UPDATE budget_categories SET planned = 6000 WHERE id = $1;`, [catering]);
        const page = await ana.get(
            `/budget/what-if?plan_${venue}=9500&plan_${catering}=6000&guests=120&per_guest=85.50&per_guest_for=${catering}`
        );
        assert.equal(page.status, 200);
        const text = textOf(page.body);
        assert.match(text, /Total with these numbers \$19,760\.00/, 'catering is 120 × 85.50, not 6,000 + 10,260');
        assert.match(text, /\$240\.00 under your \$20,000\.00 budget/);
        assert.match(page.body, new RegExp(`<option value="${catering}" selected>`));
        assert.equal(keepFields(page.body)[`plan_${catering}`], '10260.00', 'keeping saves it as the catering plan');
    });

    it('keeping only saves what was changed on the page, so someone else’s new plan survives', async () => {
        await q(`UPDATE budget_categories SET planned = 9500 WHERE id = $1;`, [venue]);
        await q(`UPDATE budget_categories SET planned = 6000 WHERE id = $1;`, [catering]);
        const page = await ana.get(`/budget/what-if?plan_${venue}=9000&plan_${catering}=6000`);
        const fields = keepFields(page.body);
        assert.equal(fields[`plan_${venue}`], '9000');
        assert.equal(fields[`plan_${catering}`], undefined, 'unchanged plans are not sent');
        await q(`UPDATE budget_categories SET planned = 7000 WHERE id = $1;`, [catering]); // meanwhile, on /budget
        assert.equal((await ana.post('/budget/what-if', fields)).location, '/budget');
        assert.equal(await planned(venue), 9000);
        assert.equal(await planned(catering), 7000);
    });

    it('exactly on budget says so', async () => {
        const page = await ana.get(`/budget/what-if?plan_${venue}=14000&plan_${catering}=6000`);
        assert.match(textOf(page.body), /Exactly your \$20,000\.00 budget/);
    });
});
