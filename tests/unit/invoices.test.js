import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    invoiceNumberLabel,
    lineAmount,
    refundTooLarge,
    refundable,
    summarizeInvoice
} from '../../src/utils/invoices.js';
import { validateDiscount, validateTaxRate } from '../../src/validators/invoices.js';

const TODAY = '2027-03-10';
const base = {
    lines: [
        { quantity: '1', unit_price: '6000.00' },
        { quantity: '3', unit_price: '33.33' }
    ],
    installments: [
        { id: 'final', label: 'Final', amount: '3049.99', due_on: '2027-06-01', position: 2 },
        { id: 'deposit', label: 'Deposit', amount: '1500.00', due_on: '2027-02-01', position: 0 },
        { id: 'second', label: 'Second', amount: '1550.00', due_on: '2027-03-01', position: 1 }
    ],
    payments: [],
    voided: false
};

describe('invoice totals', () => {
    it('takes one discount off the subtotal: an amount, or a percentage rounded half up (CLD-035)', () => {
        const none = summarizeInvoice(base, TODAY);
        assert.equal(none.subtotal, 6099.99);
        assert.equal(none.discount, 0, 'no discount leaves the total as it was');
        const amount = summarizeInvoice({ ...base, discount_kind: 'amount', discount_value: '99.99' }, TODAY);
        assert.equal(amount.subtotal, 6099.99);
        assert.equal(amount.discount, 99.99);
        assert.equal(amount.total, 6000);
        assert.equal(amount.balance, 6000);
        assert.equal(amount.unscheduled, -99.99, 'the schedule is now more than the total');
        // 10% of 6,099.99 is 609.999, which rounds to 610.00.
        const tenth = summarizeInvoice({ ...base, discount_kind: 'percent', discount_value: '10' }, TODAY);
        assert.equal(tenth.discount, 610);
        assert.equal(tenth.total, 5489.99);
        // 12.5% of 0.20 is exactly 2.5 cents: half up gives 3 cents.
        const half = { ...base, lines: [{ quantity: '1', unit_price: '0.20' }], discount_kind: 'percent' };
        assert.equal(summarizeInvoice({ ...half, discount_value: '12.50' }, TODAY).discount, 0.03);
        assert.equal(summarizeInvoice({ ...half, discount_value: '100' }, TODAY).total, 0);
    });

    it('taxes each line in whole cents, half up, and adds them up per named rate (CLD-035)', () => {
        const taxed = {
            ...base,
            lines: [
                { quantity: '1', unit_price: '100.00', tax_name: 'State', tax_rate: '6.250' },
                { quantity: '1', unit_price: '0.08', tax_name: 'State', tax_rate: '6.250' },
                { quantity: '1', unit_price: '50.00', tax_name: 'City', tax_rate: '8.875' },
                { quantity: '1', unit_price: '20.00' }
            ]
        };
        const summary = summarizeInvoice(taxed, TODAY);
        assert.equal(summary.subtotal, 170.08);
        // 6.25% of 100.00 is 6.25; of 0.08 is 0.5 cent, which rounds up to 0.01. 8.875% of 50 is 4.4375 → 4.44.
        assert.deepEqual(summary.taxes, [
            { name: 'State', rate: 6.25, amount: 6.26 },
            { name: 'City', rate: 8.875, amount: 4.44 }
        ]);
        assert.equal(summary.tax, 10.7);
        assert.equal(summary.total, 180.78);
        assert.deepEqual(summarizeInvoice(base, TODAY).taxes, [], 'untaxed lines have no tax');
    });

    it('takes the discount off before tax, sharing it over the lines to the exact cent (CLD-035)', () => {
        const lines = [
            { quantity: '1', unit_price: '100.00', tax_name: 'VAT', tax_rate: '20' },
            { quantity: '1', unit_price: '100.00' },
            { quantity: '1', unit_price: '100.00' }
        ];
        // 10.00 off 300.00: each line takes 3.33 and the first, by remainder order, 3.34.
        const summary = summarizeInvoice({ ...base, lines, discount_kind: 'amount', discount_value: '10' }, TODAY);
        assert.equal(summary.discount, 10);
        assert.deepEqual(summary.taxes, [{ name: 'VAT', rate: 20, amount: 19.33 }], '20% of 96.66');
        assert.equal(summary.total, 309.33);
        const all = summarizeInvoice({ ...base, lines, discount_kind: 'percent', discount_value: '100' }, TODAY);
        assert.equal(all.tax, 0, 'nothing left to tax');
        assert.equal(all.total, 0);
    });

    it('a discount is never more than the subtotal, and an empty invoice has none (CLD-035)', () => {
        const big = summarizeInvoice({ ...base, discount_kind: 'amount', discount_value: '9000' }, TODAY);
        assert.equal(big.discount, 6099.99);
        assert.equal(big.total, 0);
        const empty = summarizeInvoice({ ...base, lines: [], discount_kind: 'amount', discount_value: '50' }, TODAY);
        assert.equal(empty.discount, 0);
        assert.equal(empty.total, 0);
    });

    it('adds lines in cents, so 3 × 33.33 is 99.99 exactly', () => {
        const summary = summarizeInvoice(base, TODAY);
        assert.equal(summary.total, 6099.99);
        assert.equal(summary.paid, 0);
        assert.equal(summary.balance, 6099.99);
        assert.equal(summary.scheduled, 6099.99);
        assert.equal(summary.unscheduled, 0);
    });

    it('applies payments to installments in due-date order, net of refunds', () => {
        const summary = summarizeInvoice(
            {
                ...base,
                payments: [
                    { kind: 'payment', amount: '1500.00' },
                    { kind: 'payment', amount: '600.00' },
                    { kind: 'refund', amount: '100.00' }
                ]
            },
            TODAY
        );
        assert.equal(summary.paid, 2000);
        assert.equal(summary.balance, 4099.99);
        assert.deepEqual(
            summary.schedule.map((i) => [i.id, i.status, i.owed]),
            [
                ['deposit', 'paid', 0],
                ['second', 'overdue', 1050],
                ['final', 'upcoming', 3049.99]
            ]
        );
        assert.equal(summary.schedule[1].partlyPaid, true);
        assert.equal(summary.nextDue.id, 'second');
        assert.equal(summary.overdue, 1050);
    });

    it('says what is not yet scheduled, and a paid-in-full or voided invoice owes nothing', () => {
        const partial = summarizeInvoice(
            { ...base, installments: base.installments.filter((i) => i.id !== 'deposit') },
            TODAY
        );
        assert.equal(partial.unscheduled, 1500);

        const paid = summarizeInvoice({ ...base, payments: [{ kind: 'payment', amount: '6099.99' }] }, TODAY);
        assert.equal(paid.balance, 0);
        assert.equal(paid.nextDue, null);
        assert.ok(paid.schedule.every((i) => i.status === 'paid'));

        const voided = summarizeInvoice(
            { ...base, voided: true, payments: [{ kind: 'payment', amount: '10' }] },
            TODAY
        );
        assert.equal(voided.balance, 0);
        assert.equal(voided.overdue, 0);
        assert.ok(voided.schedule.every((i) => i.status === 'void'));
    });

    it('shows an overpayment as a negative balance (money to refund)', () => {
        const over = summarizeInvoice({ ...base, payments: [{ kind: 'payment', amount: '6100.99' }] }, TODAY);
        assert.equal(over.balance, -1);
        assert.equal(over.overpaid, 1, 'flagged (CLD-036)');
        assert.equal(summarizeInvoice(base, TODAY).overpaid, 0);
        const voided = { ...base, payments: [{ kind: 'payment', amount: '6100.99' }], voided: true };
        assert.equal(summarizeInvoice(voided, TODAY).overpaid, 0, 'a void invoice owes and flags nothing');
    });

    it('flags refunds above what was paid, and refuses one before it is saved (CLD-036)', () => {
        const payments = [
            { kind: 'payment', amount: '100.00' },
            { kind: 'refund', amount: '30.01' }
        ];
        assert.equal(refundable(payments), 69.99);
        assert.equal(refundTooLarge(payments, '69.99'), false, 'up to the cent is fine');
        assert.equal(refundTooLarge(payments, '70.00'), true);
        assert.equal(refundTooLarge([], '0.01'), true, 'nothing paid, nothing to refund');
        const over = summarizeInvoice({ ...base, payments: [...payments, { kind: 'refund', amount: '80' }] }, TODAY);
        assert.equal(over.overRefunded, 10.01);
        assert.equal(refundable([...payments, { kind: 'refund', amount: '80' }]), 0);
        assert.equal(summarizeInvoice({ ...base, payments }, TODAY).overRefunded, 0);
    });

    it('works out a line as quantity times price, to the cent', () => {
        assert.equal(lineAmount({ quantity: '3', unit_price: '33.33' }), 99.99);
        assert.equal(lineAmount({ quantity: '2.5', unit_price: '80' }), 200);
    });

    it('numbers invoices INV-0001 and receipts INV-0001-R2', () => {
        assert.equal(invoiceNumberLabel(1), 'INV-0001');
        assert.equal(invoiceNumberLabel(12345), 'INV-12345');
        assert.equal(invoiceNumberLabel(7, 2), 'INV-0007-R2');
    });
});

describe('invoice discount form (CLD-035)', () => {
    it('reads an amount or a percentage, and an empty value takes the discount off', () => {
        assert.deepEqual(validateDiscount({ discount_kind: 'amount', discount_value: '$1,250.50' }).data, {
            kind: 'amount',
            value: 1250.5
        });
        assert.deepEqual(validateDiscount({ discount_kind: 'percent', discount_value: '12.5%' }).data, {
            kind: 'percent',
            value: 12.5
        });
        const off = validateDiscount({ discount_kind: 'percent', discount_value: '' });
        assert.deepEqual(off.data, { kind: null, value: null });
        assert.equal(off.errors.length, 0);
    });

    it('refuses zero, a percentage above 100, nonsense and an unknown kind', () => {
        const field = (body) => validateDiscount(body).errors.map((error) => error.field);
        assert.deepEqual(field({ discount_kind: 'amount', discount_value: '0' }), ['discount_value']);
        assert.deepEqual(field({ discount_kind: 'amount', discount_value: '-5' }), ['discount_value']);
        assert.deepEqual(field({ discount_kind: 'percent', discount_value: '0' }), ['discount_value']);
        assert.deepEqual(field({ discount_kind: 'percent', discount_value: '100.01' }), ['discount_value']);
        assert.deepEqual(field({ discount_kind: 'percent', discount_value: 'ten' }), ['discount_value']);
        assert.deepEqual(field({ discount_kind: 'percent', discount_value: '100' }), []);
        assert.deepEqual(field({ discount_kind: 'bogus', discount_value: '5' }), ['discount_kind']);
        assert.deepEqual(validateDiscount({ discount_kind: 'bogus', discount_value: '5' }).data.kind, null);
    });
});

describe('tax rate form (CLD-035)', () => {
    it('reads a name and a rate with up to three decimals', () => {
        assert.deepEqual(validateTaxRate({ name: ' State sales tax ', rate: '8.875%' }).data, {
            name: 'State sales tax',
            rate: 8.875
        });
        assert.equal(validateTaxRate({ name: 'VAT', rate: '100' }).errors.length, 0);
    });

    it('refuses a missing name, zero, a rate above 100 and too many decimals', () => {
        const field = (body) => validateTaxRate(body).errors.map((error) => error.field);
        assert.deepEqual(field({ name: '', rate: '5' }), ['name']);
        assert.deepEqual(field({ name: 'Tax', rate: '0' }), ['rate']);
        assert.deepEqual(field({ name: 'Tax', rate: '100.001' }), ['rate']);
        assert.deepEqual(field({ name: 'Tax', rate: '6.2555' }), ['rate']);
        assert.deepEqual(field({ name: 'Tax', rate: 'six' }), ['rate']);
    });
});
