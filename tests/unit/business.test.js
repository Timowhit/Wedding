import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    conversionPct,
    monthRange,
    overdueByWedding,
    shiftMonth,
    summarizeRevenue,
    weddingRisks
} from '../../src/utils/business.js';
import { summarizeInvoice } from '../../src/utils/invoices.js';

const TODAY = '2027-03-10';

const invoice = (overrides = {}) => ({
    wedding_id: 'w1',
    issued_on: '2027-03-02',
    voided: false,
    lines: [{ quantity: '3', unit_price: '33.33' }],
    installments: [],
    payments: [],
    ...overrides
});

describe('business view months', () => {
    it('shifts across year ends and lists consecutive months', () => {
        assert.equal(shiftMonth('2027-01', -1), '2026-12');
        assert.equal(shiftMonth('2026-12', 1), '2027-01');
        assert.equal(shiftMonth('2027-03', -11), '2026-04');
        assert.deepEqual(monthRange('2026-11', 4), ['2026-11', '2026-12', '2027-01', '2027-02']);
    });
});

describe('business revenue', () => {
    it('invoiced counts open invoices in their issue month, in cents', () => {
        const revenue = summarizeRevenue(
            [
                invoice(),
                invoice({ issued_on: '2027-03-31' }),
                invoice({ issued_on: '2027-02-28' }),
                invoice({ issued_on: '2026-12-31' }),
                invoice({ issued_on: '2027-03-05', voided: true })
            ],
            TODAY,
            12
        );
        assert.equal(revenue.thisMonth.invoiced, 199.98, 'two invoices of 99.99, void left out');
        assert.equal(revenue.thisYear.invoiced, 299.97, 'December belongs to last year');
        assert.deepEqual(
            revenue.months.map((row) => row.month),
            monthRange('2026-04', 12)
        );
        assert.equal(revenue.months.find((row) => row.month === '2026-12').invoiced, 99.99);
        assert.equal(revenue.largest, 199.98);
    });

    it('collected is payments less refunds in the month received, and agrees with summarizeInvoice', () => {
        const paid = invoice({
            issued_on: '2026-01-15', // before the 12 months shown: still counts as collected when paid
            lines: [{ quantity: '1', unit_price: '1000' }],
            payments: [
                { kind: 'payment', amount: '400.10', received_on: '2027-02-28' },
                { kind: 'payment', amount: '200.20', received_on: '2027-03-01' },
                { kind: 'refund', amount: '50.05', received_on: '2027-03-09' }
            ]
        });
        const voidedWithRefund = invoice({
            voided: true,
            payments: [
                { kind: 'payment', amount: '99.99', received_on: '2027-03-03' },
                { kind: 'refund', amount: '99.99', received_on: '2027-03-04' }
            ]
        });
        const revenue = summarizeRevenue([paid, voidedWithRefund], TODAY, 12);
        assert.equal(revenue.thisMonth.collected, 150.15);
        assert.equal(revenue.thisYear.collected, 550.25);
        assert.equal(revenue.months.find((row) => row.month === '2027-02').collected, 400.1);
        assert.equal(
            revenue.thisYear.collected,
            summarizeInvoice(paid, TODAY).paid + summarizeInvoice(voidedWithRefund, TODAY).paid
        );
        assert.equal(revenue.outstanding, 449.75, 'the voided invoice owes nothing');
    });

    it('outstanding ignores overpaid invoices; overdue comes from the installments', () => {
        const overdue = invoice({
            lines: [{ quantity: '1', unit_price: '300' }],
            installments: [
                { id: 'a', amount: '100', due_on: '2027-03-09' },
                { id: 'b', amount: '200', due_on: '2027-03-10' }
            ],
            payments: [{ kind: 'payment', amount: '40', received_on: '2027-03-01' }]
        });
        const overpaid = invoice({ payments: [{ kind: 'payment', amount: '150', received_on: '2027-03-01' }] });
        const revenue = summarizeRevenue([overdue, overpaid], TODAY, 12);
        assert.equal(revenue.outstanding, 260, 'the overpaid invoice does not reduce what others owe');
        assert.equal(revenue.overdue, 60, 'due today is not overdue yet');
    });

    it('nothing at all gives zeros', () => {
        const revenue = summarizeRevenue([], TODAY, 12);
        assert.deepEqual(revenue.thisMonth, { invoiced: 0, collected: 0 });
        assert.equal(revenue.largest, 0);
        assert.equal(revenue.months.length, 12);
    });
});

describe('overdue installments per wedding', () => {
    it('adds each wedding’s overdue amounts in cents and leaves out weddings with none', () => {
        const due = (weddingId, amount, voided = false) =>
            invoice({
                wedding_id: weddingId,
                voided,
                lines: [{ quantity: '1', unit_price: amount }],
                installments: [{ id: 'x', amount, due_on: '2027-03-01' }]
            });
        const totals = overdueByWedding(
            [due('a', '0.10'), due('a', '0.20'), due('b', '50', true), due('c', '10')],
            TODAY
        );
        assert.deepEqual(
            [...totals],
            [
                ['a', 0.3],
                ['c', 10]
            ]
        );
    });
});

describe('lead conversion', () => {
    it('is booked out of booked plus lost, or nothing when none was decided', () => {
        assert.equal(conversionPct({ booked: 1, lost: 2 }), 33);
        assert.equal(conversionPct({ booked: 2, lost: 1 }), 67);
        assert.equal(conversionPct({ booked: 0, lost: 0 }), null);
    });
});

describe('weddings at risk', () => {
    const wedding = (overrides) => ({
        id: 'w',
        name: 'W',
        wedding_date: '2027-09-01',
        overdue_tasks: 0,
        overdue_decisions: 0,
        budget_limit: 0,
        committed: 0,
        ...overrides
    });
    const risks = (weddings, payments = [], installments = []) =>
        weddingRisks(
            { weddings, overduePayments: new Map(payments), overdueInstallments: new Map(installments) },
            TODAY,
            30
        );

    it('a wedding with nothing wrong is not listed', () => {
        assert.deepEqual(risks([wedding({ budget_limit: 100, committed: 100 })]), []);
    });

    it('lists every reason, with the wedding soon first', () => {
        const [at] = risks(
            [
                wedding({
                    id: 'a',
                    wedding_date: '2027-04-09',
                    overdue_tasks: 2,
                    overdue_decisions: 1,
                    budget_limit: 1000,
                    committed: 1000.01
                })
            ],
            [['a', 3]],
            [['a', 125.5]]
        );
        assert.deepEqual(
            at.reasons.map((reason) => [reason.key, reason.vars]),
            [
                ['business.risk.soon', { days: 30 }],
                ['business.risk.tasks', { count: 2 }],
                ['business.risk.decisions', { count: 1 }],
                ['business.risk.payments', { count: 3 }],
                ['business.risk.installments', { amount: 125.5 }],
                ['business.risk.overBudget', { amount: 0.01 }]
            ]
        );
    });

    it('soon only adds to a real problem, and only up to the window', () => {
        assert.deepEqual(risks([wedding({ wedding_date: '2027-03-11' })]), [], 'soon alone is not a risk');
        const [later] = risks([wedding({ wedding_date: '2027-04-10', overdue_tasks: 1 })]);
        assert.deepEqual(
            later.reasons.map((reason) => reason.key),
            ['business.risk.tasks'],
            '31 days away is not soon'
        );
        const [past] = risks([wedding({ wedding_date: '2027-03-01', overdue_tasks: 1 })]);
        assert.deepEqual(
            past.reasons.map((reason) => reason.key),
            ['business.risk.tasks']
        );
    });

    it('no date is a reason of its own; no budget limit is never over budget', () => {
        const [undated] = risks([wedding({ wedding_date: null, committed: 5000 })]);
        assert.deepEqual(
            undated.reasons.map((reason) => reason.key),
            ['business.risk.noDate']
        );
    });
});
