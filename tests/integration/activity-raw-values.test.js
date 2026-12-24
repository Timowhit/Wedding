import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ');

describe('activity log: default names in each reader’s language (CLD-011)', { skip: skipWithoutDb }, () => {
    let app;
    let ana; // owner, reads English
    let eva; // viewer, reads Spanish
    let weddingId;
    const q = (sql, params) => app.pool.query(sql, params);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        eva = await registeredClient(app.baseUrl, 'Eva', 'eva@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'eva@example.com';
             UPDATE users SET language = 'es' WHERE email = 'eva@example.com';`.replaceAll('$1', `'${weddingId}'`)
        );
        await eva.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
    });
    after(() => app?.close());

    it('a room named by the app reads in the reader’s language; a name someone typed stays', async () => {
        await ana.get('/layout');
        await ana.post('/layout/rooms', { name: '', width: '20', depth: '10', unit: 'm' });
        await ana.post('/layout/rooms', { name: 'Terrace', width: '20', depth: '10', unit: 'm' });

        const stored = (
            await q(
                `SELECT vars FROM activity_log WHERE wedding_id = $1 AND key = 'layout.roomAdded' ORDER BY created_at, id;`,
                [weddingId]
            )
        ).rows.map((row) => row.vars);
        assert.deepEqual(stored[0], { name: 'Room 2', _raw: { name: { key: 'layout.roomN', vars: { n: 2 } } } });
        assert.deepEqual(stored[1], { name: 'Terrace' }, 'a typed name needs no key');

        assert.match(textOf((await ana.get('/activity')).body), /Room 2 added to the plan\./);
        const spanish = textOf((await eva.get('/activity')).body);
        assert.match(spanish, /Se añadió Sala 2 al plano\./);
        assert.match(spanish, /Se añadió Terrace al plano\./);
        assert.doesNotMatch(spanish, /Room 2|Sala Sala/);
    });

    it('the author’s own notice still reads in their language, without the stored keys', async () => {
        const page = textOf((await ana.get('/layout')).body);
        assert.doesNotMatch(page, /_raw|layout\.roomN/);
    });
});
