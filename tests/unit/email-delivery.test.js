import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { emailDeliveryReport } from '../../src/utils/email-delivery.js';

const row = (kind, status, count, error = null) => ({ kind, status, error, count });

describe('email delivery alarm (CLD-059)', () => {
    it('stays quiet with nothing sent, or with an odd refused address among many sent', () => {
        assert.equal(emailDeliveryReport([]).alarm, false);
        const report = emailDeliveryReport([row('reminder', 'sent', 40), row('invite', 'failed', 2, 'EENVELOPE')]);
        assert.deepEqual(report, {
            sent: 40,
            failed: 2,
            pending: 0,
            alarm: false,
            failures: ['invite: EENVELOPE ×2']
        });
    });

    it('stays quiet below the minimum, even when everything failed', () => {
        assert.equal(emailDeliveryReport([row('invite', 'failed', 2, 'EAUTH')]).alarm, false);
    });

    it('fires when several emails failed and they are at least half of the attempts', () => {
        const report = emailDeliveryReport([
            row('reminder', 'sent', 3),
            row('reminder', 'failed', 2, 'EAUTH'),
            row('invite', 'failed', 1),
            row('rsvp', 'pending', 4)
        ]);
        assert.equal(report.alarm, true);
        assert.equal(report.pending, 4, 'unfinished attempts are counted apart');
        assert.deepEqual(report.failures, ['reminder: EAUTH ×2', 'invite: send_failed ×1']);
    });

    it('stays quiet when failures are under half', () => {
        assert.equal(emailDeliveryReport([row('reminder', 'sent', 4), row('reminder', 'failed', 3)]).alarm, false);
    });
});
