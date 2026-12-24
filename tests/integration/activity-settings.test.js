import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const tokenIn = (body) => body.match(/\/invite\/([0-9a-f-]{36})/)?.[1];
const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('activity log: wedding details, members and invites (CLD-011)', { skip: skipWithoutDb }, () => {
    let app;
    let ana; // owner
    let kim; // joins with a share link, from a wedding of her own
    let weddingId;
    let kimWeddingId;
    let kimId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const weddingOf = async (email) =>
        (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = $1;`,
                [email]
            )
        ).wedding_id;
    const keysIn = async (id) =>
        (await q('SELECT key FROM activity_log WHERE wedding_id = $1 ORDER BY created_at, id;', [id])).rows.map(
            (row) => row.key
        );

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        kim = await registeredClient(app.baseUrl, 'Kim', 'kim@example.com');
        weddingId = await weddingOf('ana@example.com');
        kimWeddingId = await weddingOf('kim@example.com');
        kimId = (await one(`SELECT id FROM users WHERE email = 'kim@example.com';`)).id;
    });
    after(() => app?.close());

    it('logs the owner’s changes to details, invites and members, and a join in the wedding joined', async () => {
        await ana.get('/settings');
        await ana.post('/settings/wedding', { name: 'Ana & Luis', wedding_date: '2027-06-12', time_zone: 'UTC' });
        await ana.post('/settings/invites', { email: '', role: 'viewer' });
        const token = tokenIn((await ana.get('/settings')).body);
        // No SMTP in tests: the invite is created and its link shown (an info message), still logged.
        await ana.post('/settings/invites', { email: 'pat@example.com', role: 'editor' });

        assert.equal((await kim.post(`/invite/${token}/accept`)).location, '/');
        await ana.post(`/settings/members/${kimId}/role`, { role: 'editor' });
        await ana.post(`/settings/members/${kimId}/delete`);
        const invite = await one(`SELECT id FROM wedding_invites WHERE invited_email = 'pat@example.com';`);
        await ana.post(`/settings/invites/${invite.id}/delete`);

        assert.deepEqual(await keysIn(weddingId), [
            'settings.weddingSaved',
            'settings.shareLinkCreated',
            'settings.inviteCreatedCopyLink',
            'invite.joined',
            'settings.roleSaved',
            'settings.memberRemoved',
            'settings.inviteRevoked'
        ]);
        assert.deepEqual(await keysIn(kimWeddingId), [], 'not the wedding Kim had open before');
        const joined = await one(`SELECT actor_name FROM activity_log WHERE key = 'invite.joined';`);
        assert.equal(joined.actor_name, 'Kim');

        const text = textOf((await ana.get('/activity')).body);
        assert.match(text, /Settings Wedding details saved\. Ana/);
        assert.match(text, /Settings Share link to join the wedding created\. Ana/);
        assert.match(text, /Settings Invite to the wedding created\. Ana/);
        assert.match(text, /Settings Joined the wedding\. Kim/);
        assert.match(text, /Settings A member’s role was changed\. Ana/);
        assert.match(text, /Settings Member removed\. Ana/);
        assert.match(text, /Settings Invite removed\. Ana/);
    });

    it('never stores an email or other value with these entries', async () => {
        const rows = (await q(`SELECT key, vars::text AS vars FROM activity_log WHERE wedding_id = $1;`, [weddingId]))
            .rows;
        assert.ok(rows.length > 0);
        for (const row of rows) assert.equal(row.vars, '{}', row.key);
        assert.equal(Number((await one(`SELECT COUNT(*) AS n FROM activity_log WHERE vars::text LIKE '%@%';`)).n), 0);
    });

    it('logs nothing for refused or personal changes', async () => {
        const before = (await keysIn(weddingId)).length;
        await ana.post(`/settings/members/${kimId}/delete`); // already gone: an error message
        await ana.post('/settings/profile', { name: 'Ana' });
        assert.equal((await keysIn(weddingId)).length, before);
    });
});
