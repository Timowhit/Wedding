import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('email log retention (CLD-057)', { skip: skipWithoutDb }, () => {
    let app;
    const q = (sql, params) => app.pool.query(sql, params);

    before(async () => {
        app = await startTestApp();
        await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
    });
    after(() => app?.close());

    it('the daily run deletes rows older than 12 months and keeps the rest', async () => {
        const { purgeOldEmailLogs } = await import('../../src/models/email-log.js');
        await q(
            `INSERT INTO email_log (kind, to_email, status, dedupe_key, created_at) VALUES
             ('reminder', 'old@example.com', 'sent', 'old-key', '2025-12-18 23:00:00+00'),
             ('reminder', 'edge@example.com', 'sent', NULL, '2025-12-19 12:00:00+00'),
             ('reminder', 'recent@example.com', 'failed', NULL, '2026-11-30 08:00:00+00');`
        );
        assert.equal(await purgeOldEmailLogs('2026-12-19'), 1);
        const left = (await q('SELECT to_email FROM email_log ORDER BY created_at;')).rows.map((row) => row.to_email);
        assert.deepEqual(left, ['edge@example.com', 'recent@example.com'], 'exactly 12 months old is kept that day');
        assert.equal(await purgeOldEmailLogs('2026-12-19'), 0, 'running again deletes nothing more');
    });

    it('counts the last day’s outcomes by kind, status and error code, without addresses (CLD-059)', async () => {
        const { countRecentEmailOutcomes } = await import('../../src/models/email-log.js');
        await q(
            `DELETE FROM email_log;
             INSERT INTO email_log (kind, to_email, status, error, created_at) VALUES
             ('invite', 'a@example.com', 'failed', 'EAUTH', now() - interval '1 hour'),
             ('invite', 'b@example.com', 'failed', 'EAUTH', now() - interval '2 hours'),
             ('reminder', 'c@example.com', 'sent', NULL, now() - interval '3 hours'),
             ('reminder', 'old@example.com', 'failed', 'EAUTH', now() - interval '25 hours');`
        );
        const rows = await countRecentEmailOutcomes(24);
        assert.deepEqual(rows, [
            { kind: 'invite', status: 'failed', error: 'EAUTH', count: 2 },
            { kind: 'reminder', status: 'sent', error: null, count: 1 }
        ]);
        assert.doesNotMatch(JSON.stringify(rows), /@/);
    });
});
