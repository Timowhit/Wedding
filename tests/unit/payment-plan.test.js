import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { splitContract } from '../../src/models/payments.js';
import { validatePaymentPlan } from '../../src/validators/payments.js';

const percent = (value) => ({ kind: 'percent', value });
const amount = (value) => ({ kind: 'amount', value });
const form = (fields = {}) => ({ deposit: '', deposit_kind: 'percent', deposit_due: '', final_days: '30', ...fields });

describe('splitting a contract into a deposit and a final payment (REQ-116)', () => {
    it('adds up to the contract to the cent, whatever the percentage', () => {
        assert.deepEqual(splitContract({ contractTotal: 1000.01, scheduled: 0, deposit: percent(33.33) }), {
            deposit: 333.3,
            final: 666.71
        });
        for (const total of [5.05, 99.99, 1234.57, 9_999_999_999.99]) {
            for (const share of [0.01, 12.5, 33.33, 50, 99]) {
                const split = splitContract({ contractTotal: total, scheduled: 0, deposit: percent(share) });
                const cents = Math.round((split.deposit ?? 0) * 100) + Math.round(split.final * 100);
                assert.equal(cents, Math.round(total * 100), `${share}% of ${total}`);
            }
        }
    });

    it('only plans what is not yet scheduled; the percentage is of the whole contract', () => {
        assert.deepEqual(splitContract({ contractTotal: 1000, scheduled: 300, deposit: percent(50) }), {
            deposit: 500,
            final: 200
        });
        assert.deepEqual(splitContract({ contractTotal: '1000.00', scheduled: '300.00', deposit: null }), {
            deposit: null,
            final: 700
        });
    });

    it('refuses a deposit that leaves nothing, and a contract with nothing left', () => {
        assert.equal(splitContract({ contractTotal: 1000, scheduled: 0, deposit: amount(1000) }), 'deposit_too_large');
        assert.equal(splitContract({ contractTotal: 1000, scheduled: 600, deposit: percent(50) }), 'deposit_too_large');
        assert.equal(splitContract({ contractTotal: 1000, scheduled: 1000, deposit: null }), 'nothing_left');
        assert.equal(splitContract({ contractTotal: 1000, scheduled: 1200, deposit: null }), 'nothing_left');
        assert.equal(splitContract({ contractTotal: null, scheduled: 0, deposit: null }), 'nothing_left');
    });

    it('reads a percentage with or without the sign, an amount, or no deposit', () => {
        assert.deepEqual(validatePaymentPlan(form({ deposit: ' 25 % ' })).data.deposit, percent(25));
        assert.deepEqual(
            validatePaymentPlan(form({ deposit: '$1,500.50', deposit_kind: 'amount' })).data.deposit,
            amount(1500.5)
        );
        assert.deepEqual(validatePaymentPlan(form({ deposit_due: '2027-02-28', final_days: '0' })), {
            values: form({ deposit_due: '2027-02-28', final_days: '0' }),
            data: { deposit: null, depositDue: '2027-02-28', finalDays: 0 },
            errors: []
        });
    });

    it('refuses what makes no sense, naming the field', () => {
        const failing = (fields) => validatePaymentPlan(form(fields)).errors.map((error) => error.field);
        for (const deposit of ['0', '100', '150', '-5', 'half', '10%%'])
            assert.deepEqual(failing({ deposit }), ['deposit'], deposit);
        for (const deposit of ['0', '25%', 'abc', '1.234'])
            assert.deepEqual(failing({ deposit, deposit_kind: 'amount' }), ['deposit'], deposit);
        for (const days of ['', '-1', '366', '1.5', 'soon'])
            assert.deepEqual(failing({ final_days: days }), ['final_days'], days);
        assert.deepEqual(failing({ deposit_due: '2027-02-30' }), ['deposit_due']);
        assert.deepEqual(failing({ deposit_kind: 'euros' }), ['deposit_kind']);
        assert.deepEqual(
            validatePaymentPlan().errors.map((error) => error.field),
            ['deposit_kind', 'final_days']
        );
    });
});
