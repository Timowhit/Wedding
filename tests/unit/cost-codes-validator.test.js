import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateCostCode, validateTimeEntry } from '../../src/validators/time.js';

const WEDDING = '11111111-1111-4111-8111-111111111111';
const CODE = '22222222-2222-4222-8222-222222222222';

describe('validateCostCode', () => {
    it('takes a name and an hourly rate, with a decimal point or comma', () => {
        assert.deepEqual(validateCostCode({ name: ' Consultation ', rate: '75.5' }).data, {
            name: 'Consultation',
            rate: 75.5
        });
        assert.equal(validateCostCode({ name: 'Calls', rate: '45,50' }).data.rate, 45.5);
        assert.equal(validateCostCode({ name: 'Free', rate: '0' }).errors.length, 0, 'a free service is allowed');
    });

    it('needs both, within limits', () => {
        const fields = (body) => validateCostCode(body).errors.map((e) => e.field);
        assert.deepEqual(fields({ name: '', rate: '10' }), ['name']);
        assert.deepEqual(fields({ name: 'x'.repeat(81), rate: '10' }), ['name']);
        assert.deepEqual(fields({ name: 'x'.repeat(80), rate: '10' }), []);
        for (const rate of ['', '-1', 'ten', '1.234', '99999999999']) {
            assert.deepEqual(fields({ name: 'Calls', rate }), ['rate'], rate);
        }
    });
});

describe('validateTimeEntry with a cost code', () => {
    const entry = { wedding_id: WEDDING, worked_on: '2027-01-02', hours: '1' };

    it('a code is optional, and must be one the person can pick', () => {
        assert.equal(validateTimeEntry(entry, [WEDDING], [CODE]).data.costCodeId, null);
        assert.equal(validateTimeEntry({ ...entry, cost_code_id: CODE }, [WEDDING], [CODE]).data.costCodeId, CODE);
        const forged = validateTimeEntry({ ...entry, cost_code_id: CODE }, [WEDDING], []);
        assert.deepEqual(
            forged.errors.map((e) => e.field),
            ['cost_code_id']
        );
        assert.equal(forged.values.cost_code_id, CODE, 'the choice is kept for the form');
    });
});
