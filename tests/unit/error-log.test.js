import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { errorLogEntry, handleError } from '../../src/middleware/errors.js';

// Shaped like the error pg raises for a duplicate email (verified against PostgreSQL 16).
const uniqueViolation = () =>
    Object.assign(new Error('duplicate key value violates unique constraint "users_email_key"'), {
        code: '23505',
        detail: 'Key (email)=(guest@example.com) already exists.',
        constraint: 'users_email_key',
        table: 'users'
    });

const fakeReq = (route) => ({
    method: 'POST',
    baseUrl: '',
    path: '/rsvp/secret-token-123',
    originalUrl: '/rsvp/secret-token-123?x=1',
    route: route ? { path: route } : undefined
});

const fakeRes = () => {
    const res = { headersSent: false, locals: { t: (key) => key }, rendered: null, statusCode: 200 };
    res.status = (code) => {
        res.statusCode = code;
        return res;
    };
    res.render = (view, locals) => {
        res.rendered = { view, locals };
    };
    return res;
};

const captureErrorLog = (fn) => {
    const spy = mock.method(console, 'error', () => {});
    try {
        fn();
        return spy.mock.calls.map((call) => call.arguments.map(String).join(' ')).join('\n');
    } finally {
        spy.mock.restore();
    }
};

describe('error log: request failures are logged without row values', () => {
    it('logs a unique violation with its code and stack but not its detail', () => {
        const res = fakeRes();
        const logged = captureErrorLog(() => handleError(uniqueViolation(), fakeReq('/rsvp/:token'), res, () => {}));
        assert.match(logged, /23505/);
        assert.match(logged, /duplicate key value violates unique constraint/);
        assert.match(logged, /POST \/rsvp\/:token/);
        assert.match(logged, /Request [0-9a-f-]{36} failed/);
        assert.doesNotMatch(logged, /guest@example\.com/);
        assert.doesNotMatch(logged, /secret-token-123/);
        assert.equal(res.statusCode, 500);
        assert.equal(res.rendered.view, 'errors/500');
    });

    it('logs no path when no route matched, since a path can hold a private token', () => {
        const entry = errorLogEntry(uniqueViolation(), fakeReq(null), 'id-1');
        assert.deepEqual(
            { requestId: entry.requestId, route: entry.route, code: entry.code },
            { requestId: 'id-1', route: '(no route)', code: '23505' }
        );
        assert.ok(!JSON.stringify(entry).includes('secret-token-123'));
    });

    it('keeps the 413 status for an oversized body and copes with a thrown non-error', () => {
        const res = fakeRes();
        const tooLarge = Object.assign(new Error('request entity too large'), { type: 'entity.too.large' });
        captureErrorLog(() => handleError(tooLarge, fakeReq('/guests'), res, () => {}));
        assert.equal(res.statusCode, 413);
        assert.equal(errorLogEntry('plain text', fakeReq(null), 'id-2').stack, 'plain text');
    });

    it('hands over to Express when the response has already started', () => {
        const res = { ...fakeRes(), headersSent: true };
        const next = mock.fn();
        const err = uniqueViolation();
        captureErrorLog(() => handleError(err, fakeReq('/guests'), res, next));
        assert.equal(next.mock.calls[0].arguments[0], err);
    });
});
