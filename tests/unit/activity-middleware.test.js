import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { activityLogger, loggedChange, noteActivity } from '../../src/middleware/activity.js';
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
        const res = { redirect: (...args) => (redirected = args), json: () => {} };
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
            },
            json: () => {}
        };
        const errors = [];
        req.next = (error) => errors.push(error);
        activityLogger({ record: async () => {} })(req, res, () => {});
        res.redirect('/guests');
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(errors.length, 1);
        assert.match(errors[0].message, /headers already sent/);
    });

    it('a noted change is logged before a JSON answer, in place of any message; a failed one is not (CLD-011)', async () => {
        const recorded = [];
        const req = request();
        let answered = null;
        const res = { statusCode: 200, redirect: () => {}, json: (body) => (answered = body) };
        activityLogger({ record: async (weddingId, entry) => recorded.push(entry) })(req, res, () => {});
        noteActivity(req, 'layout.moved', { name: 'Table 3', id: 'p1' }, { collapseMinutes: 10 });
        assert.equal(res.json({ x: 1 }), res);
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(answered, { x: 1 });
        assert.deepEqual(recorded, [
            {
                userId: 'u1',
                actorName: 'Ana',
                key: 'layout.moved',
                vars: { name: 'Table 3', id: 'p1' },
                collapseMinutes: 10
            }
        ]);

        const plain = request();
        const plainRes = { statusCode: 200, redirect: () => {}, json: () => 'sent' };
        activityLogger({ record: async (weddingId, entry) => recorded.push(entry) })(plain, plainRes, () => {});
        assert.equal(plainRes.json({}), 'sent', 'no note: answered at once, nothing logged');
        noteActivity(plain, 'layout.moved', { name: 'T', id: 'p2' });
        plainRes.statusCode = 400;
        plainRes.json({});
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(recorded.length, 1);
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
