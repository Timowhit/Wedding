import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// CLD-050: a wedding's Sent emails page. The owner and the editors (the planner's team, or a
// partner in a couple's own wedding) see what went out about that wedding only; a planner
// wedding's clients, viewers and vendors do not.

describe('sent emails (CLD-050)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let weddingId;
    let otherWeddingId;
    const members = {};
    const q = (sql, params) => app.pool.query(sql, params);
    const weddingOf = async (email) =>
        (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                 WHERE u.email = $1 AND wm.role = 'owner';`,
                [email]
            )
        ).rows[0].wedding_id;
    const setPlannerManaged = (value) =>
        q('UPDATE weddings SET planner_managed = $2 WHERE id = $1;', [weddingId, value]);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        await registeredClient(app.baseUrl, 'Zoe', 'zoe@example.com');
        weddingId = await weddingOf('ana@example.com');
        otherWeddingId = await weddingOf('zoe@example.com');
        for (const role of ['editor', 'client', 'viewer']) {
            const email = `${role}@example.com`;
            members[role] = await registeredClient(app.baseUrl, role, email);
            await q(
                `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, $2 FROM users WHERE email = $3;`,
                [weddingId, role, email]
            );
            await members[role].post('/wedding/switch', { wedding_id: weddingId });
        }
        await q(
            `INSERT INTO email_log (kind, to_email, wedding_id, status, created_at) VALUES
                ('rsvp', 'planner-notice@example.com', $1, 'sent', '2026-12-01T15:30:00Z'),
                ('invoice', 'cora@example.com', $1, 'failed', '2026-12-02T09:00:00Z'),
                ('brand-new-kind', 'odd@example.com', $1, 'pending', '2026-12-03T09:00:00Z'),
                ('rsvp', 'zoe-secret@example.com', $2, 'sent', '2026-12-01T10:00:00Z'),
                ('reminder', 'no-wedding@example.com', NULL, 'sent', '2026-12-01T10:00:00Z');`,
            [weddingId, otherWeddingId]
        );
    });

    after(() => app?.close());

    it("shows the owner this wedding's emails, newest first, and no other wedding's", async () => {
        const response = await ana.get('/emails');
        assert.equal(response.status, 200);
        const body = response.body;
        const order = ['odd@example.com', 'cora@example.com', 'planner-notice@example.com'].map((e) => body.indexOf(e));
        assert.ok(
            order.every((i) => i > 0),
            'all three are listed'
        );
        assert.deepEqual(
            [...order].sort((a, b) => a - b),
            order,
            'newest first'
        );
        assert.match(body, /RSVP notice/);
        assert.match(body, /Not sent/);
        assert.match(body, /Other email/);
        assert.doesNotMatch(body, /zoe-secret|no-wedding/);
        assert.match((await ana.get('/activity')).body, /href="\/emails"/);
    });

    it("lets the planner's team in a planner wedding see them, but not the couple's clients or viewers", async () => {
        await setPlannerManaged(true);
        try {
            const editor = await members.editor.get('/emails');
            assert.equal(editor.status, 200);
            assert.match(editor.body, /cora@example\.com/);
            for (const role of ['client', 'viewer']) {
                const response = await members[role].get('/emails');
                assert.equal(response.status, 404, `${role} is refused`);
                assert.doesNotMatch(response.body, /cora@example\.com/);
                assert.doesNotMatch((await members[role].get('/activity')).body, /href="\/emails"/);
            }
        } finally {
            await setPlannerManaged(false);
        }
    });

    it("lets a partner (editor) in a couple's own wedding see them, and keeps signed-out visitors out", async () => {
        const partner = await members.editor.get('/emails');
        assert.equal(partner.status, 200);
        assert.match(partner.body, /cora@example\.com/);
        assert.match((await members.editor.get('/activity')).body, /href="\/emails"/);
        assert.equal((await members.viewer.get('/emails')).status, 404);
        const visitor = new TestClient(app.baseUrl);
        const response = await visitor.get('/emails');
        assert.equal(response.status, 302);
        assert.match(response.location, /^\/login/);
    });

    it('says so when nothing was sent', async () => {
        await q('DELETE FROM email_log WHERE wedding_id = $1;', [weddingId]);
        assert.match((await ana.get('/emails')).body, /No emails have been sent about this wedding yet/);
    });
});
