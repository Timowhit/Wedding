import { after, before, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('error log: a real PostgreSQL unique violation', { skip: skipWithoutDb }, () => {
    let app;

    before(async () => {
        app = await startTestApp();
    });
    after(async () => app?.close());

    it('carries the guest email in detail, and the error handler leaves it out of the log', async () => {
        const { handleError } = await import('../../src/middleware/errors.js');
        const insert = `INSERT INTO users (email, password_hash) VALUES ('guest@example.com', 'x');`;
        await app.pool.query(insert);
        const err = await app.pool.query(insert).then(
            () => assert.fail('the duplicate insert should fail'),
            (error) => error
        );
        // The risk this guards against: PostgreSQL quotes the row value in detail.
        assert.equal(err.code, '23505');
        assert.match(err.detail, /guest@example\.com/);

        const spy = mock.method(console, 'error', () => {});
        const res = { headersSent: false, locals: { t: (key) => key }, status: () => res, render: () => {} };
        try {
            handleError(err, { method: 'POST', baseUrl: '', route: { path: '/register' } }, res, () => {});
        } finally {
            spy.mock.restore();
        }
        const logged = spy.mock.calls.map((call) => call.arguments.map(String).join(' ')).join('\n');
        assert.match(logged, /23505/);
        assert.doesNotMatch(logged, /guest@example\.com/);
    });
});
