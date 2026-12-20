import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_WHAT_IF_GUESTS, MAX_WHAT_IF_PER_GUEST, planField, validateWhatIf } from '../../src/validators/what-if.js';
import { whatIfTotals } from '../../src/models/payments.js';

const IDS = ['venue', 'food'];
const fieldsOf = (errors) => errors.map((error) => `${error.field}:${error.key}`);

describe('validateWhatIf', () => {
    it('reads plans, guests and a cost per guest; blank plans are none', () => {
        const { data, errors } = validateWhatIf(
            { plan_venue: '9,500', plan_food: '', guests: '120', per_guest: '$85.50', per_guest_for: 'food' },
            IDS
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data, {
            guests: 120,
            perGuest: 85.5,
            perGuestFor: 'food',
            plans: [
                { id: 'venue', planned: 9500 },
                { id: 'food', planned: null }
            ]
        });
    });

    it('shows the saved plans and guest list when a field is absent, and ignores forged categories', () => {
        const { values, data } = validateWhatIf({ plan_other: '5', per_guest_for: 'other' }, IDS, {
            defaults: { plans: { venue: '8000' }, guests: '90' }
        });
        assert.equal(values.plans.venue, '8000');
        assert.equal(values.guests, '90');
        assert.equal(data.perGuestFor, null, 'not one of the wedding’s categories: added on top');
        assert.equal(Object.hasOwn(values.plans, 'other'), false);
    });

    it('refuses wrong numbers with the field that holds them', () => {
        const { errors } = validateWhatIf({ plan_venue: 'lots', guests: '1.5', per_guest: 'abc' }, IDS);
        assert.deepEqual(fieldsOf(errors), [
            `${planField('venue')}:validation.amount`,
            'guests:whatIf.guestsNumber',
            'per_guest:validation.amount'
        ]);
    });

    it('refuses more guests than the limit, and a cost per guest above its cap', () => {
        assert.deepEqual(fieldsOf(validateWhatIf({ guests: String(MAX_WHAT_IF_GUESTS + 1) }, IDS).errors), [
            'guests:whatIf.guestsNumber'
        ]);
        assert.deepEqual(validateWhatIf({ guests: String(MAX_WHAT_IF_GUESTS) }, IDS).errors, []);
        const capped = validateWhatIf({ guests: '10', per_guest: String(MAX_WHAT_IF_PER_GUEST + 0.01) }, IDS);
        assert.deepEqual(fieldsOf(capped.errors), ['per_guest:whatIf.perGuestMax']);
        assert.deepEqual(validateWhatIf({ guests: '10', per_guest: String(MAX_WHAT_IF_PER_GUEST) }, IDS).errors, []);
    });

    it('a cost per guest without guests is a mistake on the guests field', () => {
        assert.deepEqual(fieldsOf(validateWhatIf({ guests: '', per_guest: '85' }, IDS).errors), [
            'guests:whatIf.guestsNeeded'
        ]);
        // Guests without a cost per guest are fine: nothing to multiply yet.
        assert.deepEqual(validateWhatIf({ guests: '120', per_guest: '' }, IDS).errors, []);
    });
});

describe('whatIfTotals', () => {
    const plans = [
        { id: 'venue', planned: 9500 },
        { id: 'food', planned: 6000 }
    ];

    it('adds guests × cost on top of the plans, next to the saved plans and the limit', () => {
        const totals = whatIfTotals({ plans, savedPlans: [8000, 6000], guests: 120, perGuest: 85.5, limit: 20000 });
        assert.equal(totals.perGuestTotal, 10260);
        assert.equal(totals.total, 25760);
        assert.equal(totals.plannedNow, 14000);
        assert.equal(totals.difference, 11760);
        assert.equal(totals.left, -5760);
        assert.deepEqual(totals.changed, [{ id: 'venue', planned: 9500, fromGuests: false }]);
    });

    it('lets the cost per guest stand in for one category’s plan', () => {
        const totals = whatIfTotals({
            plans,
            savedPlans: [9500, 6000],
            guests: 100,
            perGuest: 70,
            perGuestFor: 'food'
        });
        assert.equal(totals.total, 16500);
        assert.equal(totals.left, null, 'no limit set');
        assert.deepEqual(totals.changed, [{ id: 'food', planned: 7000, fromGuests: true }]);
    });

    it('works in whole cents, so fractions of a cent never creep in', () => {
        const totals = whatIfTotals({
            plans: [
                { id: 'a', planned: 0.1 },
                { id: 'b', planned: 0.2 }
            ],
            savedPlans: [null, null],
            guests: 3,
            perGuest: 0.1
        });
        assert.equal(totals.total, 0.6);
    });

    it('stays exact at the largest numbers the form takes', () => {
        const totals = whatIfTotals({
            plans: [{ id: 'a', planned: 9_999_999_999.99 }],
            savedPlans: [0],
            guests: MAX_WHAT_IF_GUESTS,
            perGuest: MAX_WHAT_IF_PER_GUEST - 0.01
        });
        assert.equal(totals.perGuestTotal, 999_999_900);
        assert.equal(totals.total, 10_999_999_899.99);
    });

    it('no guests or no cost per guest adds nothing', () => {
        const totals = whatIfTotals({ plans, savedPlans: [9500, 6000], guests: null, perGuest: 50 });
        assert.equal(totals.perGuestTotal, 0);
        assert.equal(totals.difference, 0);
        assert.deepEqual(totals.changed, []);
    });
});
