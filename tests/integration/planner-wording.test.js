import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// REQ-107: a client wedding's dashboard speaks to the planner; the couple keep their own wording.

const PASSWORD = 'correct horse battery';
const PLANNER_WORDS = [
    '<em>Client</em> wedding dashboard',
    'Set the wedding date to start the countdown.',
    'Set the wedding date<',
    'Add the first guests',
    'Start the checklist',
    'Invite the couple'
];
const COUPLE_WORDS = [
    '<em>Our</em> wedding dashboard',
    'Set your wedding date to start the countdown.',
    'Add your first guests',
    'Start your checklist'
];

describe('dashboard wording for planners (REQ-107)', { skip: skipWithoutDb }, () => {
    let app;
    let pat;
    let cora;
    const has = (body, words, expected) => {
        for (const word of words) assert.equal(body.includes(word), expected, `${expected ? 'has' : 'lacks'}: ${word}`);
    };
    const setRole = (email, role) =>
        app.pool.query(
            'UPDATE wedding_members SET role = $2 WHERE user_id = (SELECT id FROM users WHERE email = $1) AND wedding_id = (SELECT id FROM weddings WHERE planner_managed);',
            [email, role]
        );

    before(async () => {
        app = await startTestApp();
        pat = new TestClient(app.baseUrl);
        await pat.get('/register?as=planner');
        await pat.post('/register', {
            as: 'planner',
            name: 'Pat',
            email: 'pat@example.com',
            password: PASSWORD,
            confirm_password: PASSWORD
        });
        await pat.get('/planner');
        await pat.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: '' });
        const { rows } = await app.pool.query('SELECT id FROM weddings WHERE planner_managed;');
        await pat.post('/wedding/switch', { wedding_id: rows[0].id, return_to: '/' });

        cora = await registeredClient(app.baseUrl, 'Cora', 'cora@example.com');
        await app.pool.query(
            `INSERT INTO wedding_members (wedding_id, user_id, role)
             SELECT $1, id, 'client' FROM users WHERE email = 'cora@example.com';`,
            [rows[0].id]
        );
        await cora.get('/');
        await cora.post('/wedding/switch', { wedding_id: rows[0].id, return_to: '/' });
    });
    after(() => app?.close());

    it('speaks to the planner about their clients, with the same links', async () => {
        const { body } = await pat.get('/');
        has(body, PLANNER_WORDS, true);
        has(body, [...COUPLE_WORDS, 'Invite your partner'], false);
        assert.match(body, /<a href="\/guests">Add the first guests<\/a>/);
    });

    it('keeps the couple’s wording for the couple in that wedding', async () => {
        const { body } = await cora.get('/');
        has(body, COUPLE_WORDS, true);
        has(body, PLANNER_WORDS, false);
    });

    it('keeps the couple’s wording in a wedding without a planner, and for a planner who is the client', async () => {
        const dana = await registeredClient(app.baseUrl, 'Dana', 'dana@example.com');
        const own = await dana.get('/');
        has(own.body, [...COUPLE_WORDS, 'Invite your partner to plan with you'], true);

        await setRole('pat@example.com', 'client');
        has((await pat.get('/')).body, COUPLE_WORDS, true);
        await setRole('pat@example.com', 'owner');
    });

    it('says when the wedding was once it is over, and reads in every language', async () => {
        await app.pool.query(`UPDATE weddings SET wedding_date = '2020-06-06' WHERE planner_managed;`);
        assert.match((await pat.get('/')).body, /The wedding was on /);
        assert.match((await cora.get('/')).body, /Congratulations!/);
        for (const [lang, words] of [
            ['es', '<em>Panel</em> de la boda'],
            ['fr', '<em>Tableau de bord</em> du mariage'],
            ['pt', '<em>Painel</em> do casamento']
        ]) {
            await app.pool.query(`UPDATE users SET language = $1 WHERE email = 'pat@example.com';`, [lang]);
            has((await pat.get('/')).body, [words], true);
        }
    });
});
