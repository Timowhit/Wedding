import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    invoiceNumberLabel,
    lineAmount,
    refundTooLarge,
    refundable,
    summarizeInvoice
} from '../../src/utils/invoices.js';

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
