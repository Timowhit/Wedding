import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { weddingMilestones } from '../../src/utils/milestones.js';

const EMPTY = {
    vendors: { total: 0, booked: 0, declined: 0 },
    decisions: { total: 0, approved: 0 },
    money: { committed: 0, owed: 0 },
    guests: { total: 0, pending: 0 },
    scheduleItems: 0
};
const states = (figures) =>
    Object.fromEntries(weddingMilestones({ ...EMPTY, ...figures }).map((m) => [m.key, m.state]));
const byKey = (figures, key, options) =>
    weddingMilestones({ ...EMPTY, ...figures }, options).find((m) => m.key === key);

describe('weddingMilestones (CLD-074)', () => {
    it('a new wedding has four milestones, none started, in order', () => {
        const milestones = weddingMilestones(EMPTY);
        assert.deepEqual(
            milestones.map((m) => [m.key, m.state, m.href]),
            [
                ['vendors', 'todo', '/vendors'],
                ['decisions', 'todo', '/decisions'],
                ['payments', 'todo', '/budget'],
                ['details', 'todo', '/schedule']
            ]
        );
        assert.deepEqual(
            milestones.map((m) => m.detail.key),
            ['milestones.noVendors', 'milestones.noDecisions', 'milestones.nothingCommitted', 'milestones.noSchedule']
        );
    });

    it('vendors: in progress once one is booked, done when every vendor not declined is booked', () => {
        assert.equal(states({ vendors: { total: 3, booked: 0, declined: 0 } }).vendors, 'todo');
        assert.equal(states({ vendors: { total: 3, booked: 1, declined: 0 } }).vendors, 'progress');
        assert.equal(states({ vendors: { total: 3, booked: 2, declined: 1 } }).vendors, 'done');
        assert.equal(states({ vendors: { total: 2, booked: 0, declined: 2 } }).vendors, 'todo', 'all declined');
        assert.deepEqual(byKey({ vendors: { total: 4, booked: 2, declined: 1 } }, 'vendors').detail, {
            key: 'milestones.vendorsDetail',
            vars: { booked: 2, total: 3 }
        });
    });

    it('decisions: done only when every decision asked is approved', () => {
        assert.equal(states({ decisions: { total: 2, approved: 0 } }).decisions, 'todo');
        assert.equal(states({ decisions: { total: 2, approved: 1 } }).decisions, 'progress');
        assert.equal(states({ decisions: { total: 2, approved: 2 } }).decisions, 'done');
    });

    it('payments: done when something is committed and nothing is owed; the amount is formatted by the caller', () => {
        assert.equal(states({ money: { committed: 1000, owed: 1000 } }).payments, 'todo', 'nothing paid yet');
        assert.equal(states({ money: { committed: 1000, owed: 250.5 } }).payments, 'progress');
        assert.equal(states({ money: { committed: 1000, owed: 0 } }).payments, 'done');
        const owed = byKey({ money: { committed: 1000, owed: 250.5 } }, 'payments', {
            formatMoney: (amount) => `$${amount.toFixed(2)}`
        });
        assert.deepEqual(owed.detail, { key: 'milestones.stillOwed', vars: { amount: '$250.50' } });
        assert.equal(byKey({ money: { committed: 10, owed: 0 } }, 'payments').detail.key, 'milestones.allPaid');
    });

    it('final details: every guest answered and an event-day schedule', () => {
        assert.equal(states({ guests: { total: 5, pending: 5 } }).details, 'todo');
        assert.equal(states({ guests: { total: 5, pending: 2 } }).details, 'progress');
        assert.equal(states({ guests: { total: 5, pending: 0 } }).details, 'progress', 'no schedule yet');
        assert.equal(states({ scheduleItems: 3 }).details, 'progress', 'schedule but no guests');
        assert.equal(states({ guests: { total: 5, pending: 0 }, scheduleItems: 3 }).details, 'done');

        const one = byKey({ guests: { total: 5, pending: 1 } }, 'details');
        assert.deepEqual(
            [one.detail, one.href],
            [{ key: 'milestones.guestsWaitingOne', vars: { count: 1 } }, '/guests']
        );
        assert.equal(byKey({ guests: { total: 5, pending: 2 } }, 'details').detail.key, 'milestones.guestsWaiting');
        assert.equal(byKey({ scheduleItems: 1 }, 'details').href, '/guests', 'points at what is missing');
        assert.equal(
            byKey({ guests: { total: 5, pending: 0 }, scheduleItems: 1 }, 'details').detail.key,
            'milestones.detailsReady'
        );
    });
});
