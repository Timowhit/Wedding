import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bookedVendorTasks } from '../../src/utils/vendor-tasks.js';
import { translate } from '../../src/i18n/index.js';

const t = (key, vars) => translate('en', key, vars);
const es = (key, vars) => translate('es', key, vars);
const florist = { name: 'Bloom', category: 'Florist' };
const dates = (tasks) => tasks.map((task) => task.dueDate);

describe('bookedVendorTasks', () => {
    it('gives the deposit a week, and dates the rest back from the wedding day', () => {
        const tasks = bookedVendorTasks(florist, { weddingIso: '2027-06-12', today: '2027-01-10', t });
        assert.deepEqual(tasks, [
            { text: 'Pay the deposit to Bloom', category: 'Flowers', dueDate: '2027-01-17', priority: 'high' },
            { text: 'Make the final payment to Bloom', category: 'Flowers', dueDate: '2027-05-13', priority: 'high' },
            { text: 'Confirm arrival time with Bloom', category: 'Flowers', dueDate: '2027-06-05', priority: 'normal' }
        ]);
    });

    it('counts days across a month, a year and a leap day', () => {
        assert.deepEqual(dates(bookedVendorTasks(florist, { weddingIso: '2028-03-05', today: '2027-12-28', t })), [
            '2028-01-04',
            '2028-02-04',
            '2028-02-27'
        ]);
    });

    it('a late booking gets tasks due today, never overdue, and none after the wedding day', () => {
        // Final payment and arrival would be in the past; the deposit would fall after the wedding.
        assert.deepEqual(dates(bookedVendorTasks(florist, { weddingIso: '2027-06-12', today: '2027-06-08', t })), [
            '2027-06-12',
            '2027-06-08',
            '2027-06-08'
        ]);
        assert.deepEqual(dates(bookedVendorTasks(florist, { weddingIso: '2027-06-12', today: '2027-06-12', t })), [
            '2027-06-12',
            '2027-06-12',
            '2027-06-12'
        ]);
    });

    it('without a wedding date only the deposit has a date', () => {
        assert.deepEqual(dates(bookedVendorTasks(florist, { weddingIso: null, today: '2027-01-10', t })), [
            '2027-01-17',
            null,
            null
        ]);
    });

    it('a wedding that is over gets no tasks', () => {
        assert.deepEqual(bookedVendorTasks(florist, { weddingIso: '2027-06-12', today: '2027-06-13', t }), []);
    });

    it('files tasks under the matching checklist category, or Other', () => {
        const category = (vendorCategory) =>
            bookedVendorTasks({ name: 'X', category: vendorCategory }, { weddingIso: null, today: '2027-01-10', t })[0]
                .category;
        assert.equal(category('Photographer'), 'Photography');
        assert.equal(category('Caterer'), 'Catering');
        assert.equal(category('Hair & Makeup'), 'Beauty');
        assert.equal(category('DJ / Band'), 'Other');
        assert.equal(category(null), 'Other');
    });

    it('writes the tasks in the language of the person booking', () => {
        const [deposit] = bookedVendorTasks(florist, { weddingIso: null, today: '2027-01-10', t: es });
        assert.equal(deposit.text, 'Pagar el depósito a Bloom');
    });

    it('leaves out the deposit task once a payment to the vendor is marked paid (CLD-051)', () => {
        const tasks = bookedVendorTasks(florist, {
            weddingIso: '2027-06-12',
            today: '2027-01-10',
            t,
            depositPaid: true
        });
        assert.deepEqual(
            tasks.map((task) => task.text),
            ['Make the final payment to Bloom', 'Confirm arrival time with Bloom']
        );
    });

    it('links each task to a saved vendor by its key, so a rename can follow it (CLD-051)', () => {
        const tasks = bookedVendorTasks(
            { ...florist, id: 'v-1' },
            { weddingIso: '2027-06-12', today: '2027-01-10', t }
        );
        assert.deepEqual(
            tasks.map(({ vendorId, vendorTask }) => [vendorId, vendorTask]),
            [
                ['v-1', 'deposit'],
                ['v-1', 'finalPayment'],
                ['v-1', 'confirmArrival']
            ]
        );
        assert.equal(bookedVendorTasks(florist, { weddingIso: null, today: '2027-01-10', t })[0].vendorId, undefined);
    });
});
