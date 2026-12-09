import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// CLD-073: in a planner wedding, a decision can name one of the asker's checklist templates; the
// first approval adds its tasks, dated from the wedding day, in the same transaction as the answer.

const PASSWORD = 'correct horse battery';
const WEDDING_DATE = '2031-06-14';
const TEMPLATE_ITEMS = [
    { text: 'Book the string quartet', category: 'Music', daysBefore: 120 },
    {
        text: 'Send the quartet the song list',
        category: 'Music',
        daysBefore: 30,
        waitsFor: ['Book the string quartet']
    }
];

const registerPlanner = async (baseUrl, name, email) => {
    const client = new TestClient(baseUrl);
    await client.get('/register?as=planner');
    await client.post('/register', { as: 'planner', name, email, password: PASSWORD, confirm_password: PASSWORD });
    return client;
};

describe('approval-triggered tasks (CLD-073)', { skip: skipWithoutDb }, () => {
    let app;
    let pat; // planner who owns the wedding
    let cora; // the couple (client)
    let vic; // viewer
    let weddingId;
    let patTemplate;
    let quinnTemplate;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const tasks = async () =>
        (
            await q(
                `SELECT text, to_char(due_date, 'YYYY-MM-DD') AS due FROM checklist_tasks
                 WHERE wedding_id = $1 ORDER BY text;`,
                [weddingId]
            )
        ).rows;
    const clearTasks = () => q('DELETE FROM checklist_tasks WHERE wedding_id = $1;', [weddingId]);
    const saveTemplate = async (email, name, items = TEMPLATE_ITEMS) =>
        (
            await one(
                `INSERT INTO templates (user_id, kind, name, items)
                 SELECT id, 'checklist', $2, $3::jsonb FROM users WHERE email = $1 RETURNING id;`,
                [email, name, JSON.stringify(items)]
            )
        ).id;
    const ask = async (title, templateId) => {
        await pat.get('/decisions');
        const response = await pat.post('/decisions', {
            title,
            details: '',
            due_date: '',
            on_approve_template_id: templateId
        });
        const row = await one('SELECT id FROM decisions WHERE title = $1;', [title]);
        return { response, id: row?.id };
    };
    const answer = async (id, status = 'approved', comment = '') => {
        await cora.get('/decisions');
        return cora.post(`/decisions/${id}/answer`, { status, comment });
    };
    const inviteToken = async (role) => {
        const tokensOn = async () =>
            new Set([...(await pat.get('/settings')).body.matchAll(/\/invite\/([0-9a-f-]{36})/g)].map((m) => m[1]));
        const known = await tokensOn();
        await pat.post('/settings/invites', { email: '', role });
        return [...(await tokensOn())].find((token) => !known.has(token));
    };
    const join = async (name, email, role) => {
        const token = await inviteToken(role);
        const member = await registeredClient(app.baseUrl, name, email);
        await member.get(`/invite/${token}`);
        await member.post(`/invite/${token}/accept`);
        return member;
    };

    before(async () => {
        app = await startTestApp();
        pat = await registerPlanner(app.baseUrl, 'Pat', 'pat@example.com');
        await registerPlanner(app.baseUrl, 'Quinn', 'quinn@example.com'); // another planner, not in the wedding
        await pat.get('/planner');
        await pat.post('/planner/weddings', { name: 'Cora & Ben', wedding_date: WEDDING_DATE });
        weddingId = (await one(`SELECT id FROM weddings WHERE name = 'Cora & Ben';`)).id;
        cora = await join('Cora', 'cora@example.com', 'client');
        vic = await join('Vic', 'vic@example.com', 'viewer');
        patTemplate = await saveTemplate('pat@example.com', 'Music bookings');
        quinnTemplate = await saveTemplate('quinn@example.com', 'Quinn private list');
    });
    after(() => app?.close());

    it('the planner can choose only their own checklist templates', async () => {
        const page = (await pat.get('/decisions')).body;
        assert.match(page, /name="on_approve_template_id"/);
        assert.match(page, /Music bookings/);
        assert.doesNotMatch(page, /Quinn private list/, "another planner's templates are not offered");

        const { response, id } = await ask('Tampered choice', quinnTemplate);
        assert.equal(response.status, 400, "another planner's template id is refused");
        assert.equal(id, undefined, 'nothing is saved');
    });

    it('the first approval adds the tasks, dated from the wedding day, with their links', async () => {
        await clearTasks();
        const { id } = await ask('Choose the ceremony music', patTemplate);
        assert.equal((await tasks()).length, 0, 'asking adds nothing yet');
        assert.match((await pat.get('/decisions')).body, /When approved, adds the tasks of “Music bookings”/);

        await answer(id, 'changes_requested', 'More options please');
        assert.equal((await tasks()).length, 0, 'sending it back adds nothing');

        assert.equal((await answer(id)).status, 302);
        assert.deepEqual(await tasks(), [
            { text: 'Book the string quartet', due: '2031-02-14' },
            { text: 'Send the quartet the song list', due: '2031-05-15' }
        ]);
        const link = await one(
            `SELECT count(*)::int AS n FROM checklist_task_dependencies d
             JOIN checklist_tasks t ON t.id = d.task_id WHERE t.wedding_id = $1;`,
            [weddingId]
        );
        assert.equal(link.n, 1, 'the "waits for" link comes with the tasks');
        assert.ok(
            (await one('SELECT on_approve_applied_at FROM decisions WHERE id = $1;', [id])).on_approve_applied_at
        );
        assert.match((await pat.get('/decisions')).body, /Tasks of “Music bookings” added on approval/);

        // Approving again (a stale page) is refused, and reopening then approving adds nothing more.
        await answer(id);
        await pat.get('/decisions');
        await pat.post(`/decisions/${id}/reopen`);
        await answer(id);
        assert.equal((await tasks()).length, 2, 'the template is applied once');
    });

    it('a failure while adding the tasks leaves the decision unanswered', async () => {
        await clearTasks();
        const { id } = await ask('Pick the first dance', patTemplate);
        await q(`CREATE FUNCTION fail_task_insert() RETURNS trigger LANGUAGE plpgsql AS
                 $$ BEGIN RAISE EXCEPTION 'test failure'; END $$;`);
        await q(`CREATE TRIGGER fail_task_insert BEFORE INSERT ON checklist_tasks
                 FOR EACH ROW EXECUTE FUNCTION fail_task_insert();`);
        try {
            const response = await answer(id);
            assert.equal(response.status, 500);
        } finally {
            await q('DROP TRIGGER fail_task_insert ON checklist_tasks; DROP FUNCTION fail_task_insert();');
        }
        const decision = await one('SELECT status, on_approve_applied_at FROM decisions WHERE id = $1;', [id]);
        assert.deepEqual(decision, { status: 'open', on_approve_applied_at: null });
        assert.equal((await tasks()).length, 0);

        assert.equal((await answer(id)).status, 302, 'approving again works once the fault is gone');
        assert.equal((await tasks()).length, 2);
    });

    it('a template deleted after it was chosen never blocks the approval', async () => {
        await clearTasks();
        const doomed = await saveTemplate('pat@example.com', 'Soon deleted');
        const { id } = await ask('Choose the cake', doomed);
        await pat.get('/templates');
        await pat.post(`/templates/${doomed}/delete`);
        assert.equal(
            (await one('SELECT on_approve_template_id FROM decisions WHERE id = $1;', [id])).on_approve_template_id,
            null
        );

        assert.equal((await answer(id)).status, 302);
        assert.equal((await one('SELECT status FROM decisions WHERE id = $1;', [id])).status, 'approved');
        assert.equal((await tasks()).length, 0);
    });

    it('a template whose owner left the wedding adds nothing', async () => {
        await clearTasks();
        const { id } = await ask('Choose the flowers', patTemplate);
        // As if another asker chose it and has since lost their place: only owners' and editors' templates apply.
        await q('UPDATE decisions SET on_approve_template_id = $2 WHERE id = $1;', [id, quinnTemplate]);
        assert.equal((await answer(id)).status, 302);
        assert.equal((await tasks()).length, 0);
    });

    it('a wedding with no date gets the tasks without due dates', async () => {
        await clearTasks();
        await q('UPDATE weddings SET wedding_date = NULL WHERE id = $1;', [weddingId]);
        try {
            const { id } = await ask('Choose the readings', patTemplate);
            await answer(id);
            assert.deepEqual(await tasks(), [
                { text: 'Book the string quartet', due: null },
                { text: 'Send the quartet the song list', due: null }
            ]);
        } finally {
            await q('UPDATE weddings SET wedding_date = $2 WHERE id = $1;', [weddingId, WEDDING_DATE]);
        }
    });

    it('editing keeps or changes the choice; the couple and viewers never see or set it', async () => {
        const { id } = await ask('Choose the menu', patTemplate);
        const edit = (await pat.get(`/decisions/${id}/edit`)).body;
        assert.match(edit, /<option value="[0-9a-f-]{36}" selected>Music bookings<\/option>/);
        await pat.post(`/decisions/${id}/edit`, {
            title: 'Choose the menu',
            details: '',
            due_date: '',
            on_approve_template_id: ''
        });
        assert.equal(
            (await one('SELECT on_approve_template_id FROM decisions WHERE id = $1;', [id])).on_approve_template_id,
            null
        );

        for (const member of [cora, vic]) {
            const page = (await member.get('/decisions')).body;
            assert.doesNotMatch(page, /on_approve_template_id|Music bookings/);
            const refused = await member.post('/decisions', { title: 'Sneaky', on_approve_template_id: patTemplate });
            assert.equal(refused.status, 302);
            assert.equal(await one(`SELECT id FROM decisions WHERE title = 'Sneaky';`), undefined);
        }
    });

    it("a couple's own wedding has no trigger", async () => {
        const ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        const anaTemplate = await saveTemplate('ana@example.com', 'Ana list');
        await ana.get('/decisions');
        assert.doesNotMatch((await ana.get('/decisions')).body, /on_approve_template_id/);
        const tampered = await ana.post('/decisions', {
            title: 'Our question',
            details: '',
            due_date: '',
            on_approve_template_id: anaTemplate
        });
        assert.equal(tampered.status, 400, 'a tampered choice is refused, not stored');
        assert.equal(await one(`SELECT id FROM decisions WHERE title = 'Our question';`), undefined);
    });
});
