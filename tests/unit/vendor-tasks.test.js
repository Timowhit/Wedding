import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { bookedVendorTasks, vendorTaskSettings } from '../../src/utils/vendor-tasks.js';
import { validateVendorTaskPrefs } from '../../src/validators/vendor-tasks.js';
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

    it("follows the owner's own version: tasks off, own wording with the name, other days (CLD-051)", () => {
        const prefs = {
            deposit: { on: true, text: 'Send {name} the retainer', days: 3 },
            finalPayment: { on: false, text: null, days: null },
            confirmArrival: { on: true, text: null, days: 2 }
        };
        const tasks = bookedVendorTasks(florist, { weddingIso: '2027-06-12', today: '2027-01-10', t, prefs });
        assert.deepEqual(
            tasks.map((task) => [task.text, task.dueDate]),
            [
                ['Send Bloom the retainer', '2027-01-13'],
                ['Confirm arrival time with Bloom', '2027-06-10']
            ]
        );
    });

    it('treats missing, broken or out-of-range choices as the standard task', () => {
        const standard = vendorTaskSettings(null);
        assert.deepEqual(vendorTaskSettings({}), standard);
        assert.deepEqual(
            vendorTaskSettings({
                deposit: { days: -1, text: '   ' },
                finalPayment: 'x',
                confirmArrival: { days: 9999 }
            }),
            standard
        );
        assert.deepEqual(
            standard.map(({ key, on, days, afterBooking }) => [key, on, days, afterBooking]),
            [
                ['deposit', true, 7, true],
                ['finalPayment', true, 30, false],
                ['confirmArrival', true, 7, false]
            ]
        );
    });
});

describe('validateVendorTaskPrefs', () => {
    it('reads boxes, wording and days; empty means the standard ones', () => {
        const { data, errors } = validateVendorTaskPrefs({
            task_deposit_on: 'on',
            task_deposit_text: '  Retainer for {name} ',
            task_deposit_days: '0',
            task_confirmArrival_on: 'on',
            task_confirmArrival_days: ''
        });
        assert.deepEqual(errors, []);
        assert.deepEqual(data, {
            deposit: { on: true, text: 'Retainer for {name}', days: 0 },
            finalPayment: { on: false, text: null, days: null },
            confirmArrival: { on: true, text: null, days: null }
        });
    });

    it('refuses days that are not whole, negative or too many, and wording that is too long', () => {
        const { errors, values } = validateVendorTaskPrefs({
            task_deposit_days: '2.5',
            task_finalPayment_days: '-3',
            task_confirmArrival_days: '366',
            task_deposit_text: 'x'.repeat(201)
        });
        assert.deepEqual(errors.map((error) => error.field).sort(), [
            'task_confirmArrival_days',
            'task_deposit_days',
            'task_deposit_text',
            'task_finalPayment_days'
        ]);
        assert.equal(values.deposit.days, '2.5', 'what was typed comes back');
    });
});
