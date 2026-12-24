import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { activityLogger, loggedChange } from '../../src/middleware/activity.js';
import { readActivityCursor } from '../../src/validators/activity.js';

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

    it('a success message that counts nothing is not logged (CLD-011)', () => {
        const req = request();
        req.session.flash = { type: 'success', key: 'music.sectionCleared', vars: { count: 0, section: 'Dinner' } };
        assert.equal(loggedChange(req), null);
        req.session.flash.vars.count = 3;
        assert.equal(loggedChange(req)?.key, 'music.sectionCleared');
    });

    it('logs wedding settings only where the route opts in, and never their values (CLD-011)', () => {
        const req = request();
        // The agency's own invites set the same message with an open wedding: not that wedding's change.
        req.session.flash = { type: 'success', key: 'settings.inviteSent', vars: { email: 'pat@example.com' } };
        assert.equal(loggedChange(req), null);
        req.logsWeddingSettings = true;
        assert.deepEqual(loggedChange(req), { key: 'settings.inviteSent', vars: {} });
        req.session.flash = { type: 'info', key: 'settings.inviteCreatedCopyLink', vars: { email: 'pat@example.com' } };
        assert.deepEqual(loggedChange(req), { key: 'settings.inviteCreatedCopyLink', vars: {} });
        req.session.flash = { type: 'success', key: 'settings.profileSaved', vars: {} };
        assert.equal(loggedChange(req), null, 'personal settings never');
        req.session.flash = { type: 'error', key: 'settings.memberMissing', vars: {} };
        assert.equal(loggedChange(req), null);
    });

    it('reads the paging cursor with its id, and still takes a bare timestamp', () => {
        const id = '0b7c6a2e-1d3f-4e5a-9b8c-7d6e5f4a3b2c';
        assert.deepEqual(readActivityCursor(`2026-12-20T10:00:00.123456+00:00~${id}`), {
            at: '2026-12-20T10:00:00.123456+00:00',
            id
        });
        assert.deepEqual(readActivityCursor('2026-12-20T10:00:00Z'), { at: '2026-12-20T10:00:00Z', id: null });
        for (const bad of [`2026-12-20T10:00:00Z~nope`, `2026-12-20T10:00:00Z~${id}~x`, `~${id}`, 42, undefined]) {
            assert.equal(readActivityCursor(bad), null, String(bad));
        }
    });
});
