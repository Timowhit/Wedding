import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { activityLogger } from '../../src/middleware/activity.js';

const request = () => ({
    method: 'POST',
    wedding: { id: 'w1' },
    session: { user: { id: 'u1', name: 'Ana' }, flash: { type: 'success', key: 'guests.added', vars: { name: 'Bea' } } }
});

describe('activity middleware', () => {
    it('records the change, then redirects', async () => {
        const recorded = [];
        const req = request();
        let redirected = null;
        const res = { redirect: (...args) => (redirected = args) };
        activityLogger({ record: async (weddingId, entry) => recorded.push([weddingId, entry]) })(req, res, () => {});
        await new Promise((resolve) => {
            const original = res.redirect;
            original('/guests');
            setImmediate(resolve);
        });
        assert.deepEqual(redirected, ['/guests']);
        assert.equal(recorded[0][0], 'w1');
        assert.equal(recorded[0][1].key, 'guests.added');
    });

    it('a redirect that fails after the write goes to the error handler, never crashes the process', async () => {
        const req = request();
        const res = {
            redirect: () => {
                throw new Error('headers already sent');
            }
        };
        const errors = [];
        req.next = (error) => errors.push(error);
        activityLogger({ record: async () => {} })(req, res, () => {});
        res.redirect('/guests');
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(errors.length, 1);
        assert.match(errors[0].message, /headers already sent/);
    });
});
