import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    assessBandwidth,
    assessTeamBandwidth,
    conversionPct,
    hoursAgainstBudget,
    monthRange,
    overdueByWedding,
    readDrillMonth,
    shiftMonth,
    summarizeRevenue,
    teamRow,
    weddingRisks,
    weddingsPerMonth
} from '../../src/utils/business.js';
import { validateBusiness } from '../../src/validators/auth.js';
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

describe('readDrillMonth (business view month drill-down)', () => {
    it('opens months of the two tables, crossing year ends', () => {
        assert.equal(readDrillMonth('2027-03', '2027-03', 12), '2027-03');
        assert.equal(readDrillMonth('2026-04', '2027-03', 12), '2026-04', 'eleven months back');
        assert.equal(readDrillMonth('2028-02', '2027-03', 12), '2028-02', 'eleven months ahead');
        assert.equal(readDrillMonth('2026-12', '2027-01', 12), '2026-12', 'December before January');
        assert.equal(readDrillMonth('2027-01', '2026-12', 12), '2027-01', 'January after December');
    });

    it('opens nothing outside them or for anything that is not a month', () => {
        assert.equal(readDrillMonth('2026-03', '2027-03', 12), null, 'twelve months back');
        assert.equal(readDrillMonth('2028-03', '2027-03', 12), null, 'twelve months ahead');
        for (const value of ['2027-13', '2027-00', '2027-3', '2027-03-01', '', 'all', undefined, ['2027-03'], 202703])
            assert.equal(readDrillMonth(value, '2027-03', 12), null, String(value));
    });
});

describe('hoursAgainstBudget', () => {
    const totals = [
        { wedding_id: 'a', wedding_name: 'Ada', minutes: 600, rate: 45.5, amount: 455, unpriced_minutes: 0 },
        { wedding_id: 'b', wedding_name: 'Ben', minutes: 90, rate: null, amount: null, unpriced_minutes: 90 },
        { wedding_id: 'c', wedding_name: 'Cy', minutes: 20, rate: null, amount: 0.03, unpriced_minutes: 0 }
    ];

    it('compares logged hours with the hours the planner can work, money in whole cents', () => {
        const result = hoursAgainstBudget({ minutes: 710, monthlyHours: 10, collected: 1000.1, totals });
        assert.equal(result.budgetMinutes, 600);
        assert.equal(result.usedPct, 118);
        assert.equal(result.leftMinutes, 0);
        assert.equal(result.overMinutes, 110);
        assert.equal(result.value, 455.03, 'no floating-point drift');
        assert.equal(result.unratedMinutes, 90);
        assert.equal(result.perHour, 84.52, '1000.10 over 11h 50m, to the cent');
        assert.deepEqual(
            result.weddings.map((w) => w.name),
            ['Ada', 'Ben', 'Cy']
        );
    });

    it('has no per-hour figure without logged time', () => {
        const result = hoursAgainstBudget({ minutes: 0, monthlyHours: 120, collected: 500, totals: [] });
        assert.equal(result.perHour, null);
        assert.equal(result.usedPct, 0);
        assert.equal(result.leftMinutes, 7200);
        assert.equal(result.value, 0);
    });
});

describe('assessBandwidth', () => {
    const thresholds = { roomPct: 75, automatePct: 120 };
    // Three months of history: 60h on 2 weddings, 60h on 2, 60h on 2 = 30h per wedding a month.
    const history = [
        { month: '2026-12', minutes: 3600, weddings: 2 },
        { month: '2027-01', minutes: 3600, weddings: 2 },
        { month: '2027-02', minutes: 3600, weddings: 2 }
    ];
    const dated = (...dates) => dates.map((wedding_date) => ({ wedding_date }));
    const assess = (facts) =>
        assessBandwidth(
            { month: '2027-03', thisMonth: '2027-03', monthlyHours: 120, loggedMinutes: 0, history, ...facts },
            thresholds
        );

    it('counts weddings dated in the month or later, and undated ones, at the month edges', () => {
        const result = assess({ weddings: dated('2027-02-28', '2027-03-01', '2027-03-31', '2028-01-01', null) });
        assert.equal(result.active, 4, 'the last day of February is over; 1 March counts');
        assert.equal(result.undated, 1);
        const april = assess({ month: '2027-04', weddings: dated('2027-03-31', '2027-04-01') });
        assert.equal(april.active, 1, '31 March is over by April');
        const january = assessBandwidth(
            {
                month: '2028-01',
                thisMonth: '2027-03',
                monthlyHours: 120,
                loggedMinutes: 0,
                history,
                weddings: dated('2027-12-31', '2028-01-01')
            },
            thresholds
        );
        assert.equal(january.active, 1, 'New Year’s Eve is over by January');
    });

    it('says how many more weddings fit when there is room', () => {
        const result = assess({ weddings: dated('2027-05-01') });
        assert.equal(result.perWeddingMinutes, 1800);
        assert.equal(result.expectedMinutes, 1800);
        assert.equal(result.pct, 25);
        assert.equal(result.verdict, 'room');
        assert.equal(result.spareWeddings, 3);
    });

    it('is near full from the room threshold up to 100%', () => {
        assert.equal(assess({ weddings: dated('2027-05-01', '2027-05-02', '2027-05-03') }).verdict, 'near', '75%');
        const full = assess({ weddings: dated('2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04') });
        assert.equal(full.pct, 100);
        assert.equal(full.verdict, 'near');
        assert.equal(full.spareWeddings, 0);
    });

    it('suggests automation for a small overload and another planner beyond it', () => {
        const five = assess({ weddings: dated(...Array(5).fill('2027-06-01')) });
        assert.equal(five.pct, 125);
        assert.equal(five.verdict, 'hire');
        assert.equal(five.overMinutes, 1800);
        assert.equal(five.extraPlanners, 1);
        const automate = assessBandwidth(
            {
                month: '2027-03',
                thisMonth: '2027-03',
                monthlyHours: 140,
                loggedMinutes: 0,
                history,
                weddings: dated(...Array(5).fill('2027-06-01'))
            },
            thresholds
        );
        assert.equal(automate.pct, 107);
        assert.equal(automate.verdict, 'automate');
        assert.equal(automate.extraPlanners, 0);
        const many = assess({ weddings: dated(...Array(13).fill('2027-06-01')) });
        assert.equal(many.extraPlanners, 3, '390h needed, 270h over, at 120h each');
    });

    it('never expects less this month than already logged, but does for months ahead', () => {
        assert.equal(assess({ weddings: [], loggedMinutes: 6000 }).expectedMinutes, 6000);
        assert.equal(assess({ month: '2027-04', weddings: [], loggedMinutes: 6000 }).expectedMinutes, 0);
    });

    it('has no answer without logged time to average', () => {
        const result = assess({ history: [], weddings: dated('2027-05-01') });
        assert.equal(result.verdict, 'unknown');
        assert.equal(result.expectedMinutes, null);
        assert.equal(result.active, 1);
    });
});

describe('assessTeamBandwidth (the whole business)', () => {
    const thresholds = { roomPct: 75, automatePct: 120 };
    const planner = (expectedHours, { hours = 120, historyHours = 60, weddingMonths = 6, active = 2 } = {}) =>
        assessBandwidth(
            {
                month: '2027-03',
                thisMonth: '2027-02',
                monthlyHours: hours,
                loggedMinutes: 0,
                history: [{ minutes: historyHours * 60, weddings: weddingMonths }],
                weddings: Array.from({ length: active }, () => ({ wedding_date: '2027-03-15' }))
            },
            thresholds
        );
    const unknown = assessBandwidth(
        { month: '2027-03', thisMonth: '2027-02', monthlyHours: 120, loggedMinutes: 0, history: [], weddings: [] },
        thresholds
    );

    it('with one planner, the answer is that planner’s own', () => {
        const own = planner(20, { active: 2 });
        const team = assessTeamBandwidth([own], thresholds);
        for (const key of ['verdict', 'pct', 'expectedMinutes', 'budgetMinutes', 'spareWeddings', 'perWeddingMinutes'])
            assert.equal(team[key], own[key], key);
        assert.equal(team.planners, 1);
        assert.equal(team.unknownPlanners, 0);
    });

    it('adds up the planners’ expected hours against their hours, and counts more planners needed', () => {
        // 10h per wedding a month each: 14 weddings = 140h of 120h, and 4 weddings = 40h of 120h.
        const busy = planner(0, { active: 14 });
        const quiet = planner(0, { active: 4 });
        assert.equal(busy.verdict, 'automate');
        const team = assessTeamBandwidth([busy, quiet], thresholds);
        assert.equal(team.expectedMinutes, 180 * 60);
        assert.equal(team.budgetMinutes, 240 * 60);
        assert.equal(team.pct, 75);
        assert.equal(team.verdict, 'near', 'one planner over, the business still within its hours');
        const overloaded = assessTeamBandwidth([busy, planner(0, { active: 30 })], thresholds);
        assert.equal(overloaded.verdict, 'hire');
        assert.equal(overloaded.overMinutes, (440 - 240) * 60);
        assert.equal(overloaded.extraPlanners, 2, '200h over, at 120h a planner');
    });

    it('leaves out planners with no history instead of counting them as free', () => {
        const team = assessTeamBandwidth([planner(0, { active: 9 }), unknown], thresholds);
        assert.equal(team.unknownPlanners, 1);
        assert.equal(team.budgetMinutes, 120 * 60);
        assert.equal(team.pct, 75);
        assert.equal(assessTeamBandwidth([unknown, unknown], thresholds).verdict, 'unknown');
        assert.equal(assessTeamBandwidth([], thresholds).verdict, 'unknown');
    });
});

describe('weddingsPerMonth', () => {
    it('counts each wedding once per month, months with none as 0, outside the range never', () => {
        const weddings = [
            { id: 'a', wedding_date: '2027-03-01' },
            { id: 'a', wedding_date: '2027-03-01' },
            { id: 'b', wedding_date: '2027-03-31' },
            { id: 'c', wedding_date: '2027-05-10' },
            { id: 'd', wedding_date: '2027-02-28' },
            { id: 'e', wedding_date: null }
        ];
        assert.deepEqual(weddingsPerMonth(weddings, '2027-03', 3), [
            { month: '2027-03', weddings: 2 },
            { month: '2027-04', weddings: 0 },
            { month: '2027-05', weddings: 1 }
        ]);
    });
});

describe('teamRow (agency Team page, CLD-018 release 3)', () => {
    it('turns a planner’s figures into totals only: weddings, overdue tasks, hours, money and leads', () => {
        const revenue = {
            thisMonth: { invoiced: 1200, collected: 300 },
            thisYear: { invoiced: 5000, collected: 4100.5 },
            outstanding: 900,
            overdue: 0,
            months: [],
            largest: 0
        };
        const row = teamRow(
            {
                revenue,
                weddings: [
                    { id: 'a', name: 'Secret', wedding_date: '2027-03-20' },
                    { id: 'b', wedding_date: '2027-08-01' },
                    { id: 'c', wedding_date: '2028-03-01' },
                    { id: 'd', wedding_date: null }
                ],
                risks: [{ overdue_tasks: 2 }, { overdue_tasks: 0 }, { overdue_tasks: 3 }],
                minutes: 95,
                pipeline: {
                    byStage: { inquiry: 2, consultation: 1, proposal: 0, contract: 1, booked: 7, lost: 4 },
                    booked: 3,
                    lost: 1
                }
            },
            '2027-03',
            12
        );
        assert.deepEqual(row, {
            weddingsThisMonth: 1,
            weddingsAhead: 2,
            overdueTasks: 5,
            minutes: 95,
            invoicedMonth: 1200,
            collectedMonth: 300,
            invoicedYear: 5000,
            collectedYear: 4100.5,
            outstanding: 900,
            openLeads: 4,
            bookedLeads: 3
        });
    });
});

describe('validateBusiness: hours a month', () => {
    it('takes whole hours from 1 to 744, or blank', () => {
        assert.equal(validateBusiness({ monthly_hours: '' }).data.monthlyHours, null);
        assert.equal(validateBusiness({ monthly_hours: ' 120 ' }).data.monthlyHours, 120);
        assert.equal(validateBusiness({ monthly_hours: '744' }).errors.length, 0);
        for (const bad of ['0', '745', '12.5', '-3', 'ten', '1e2', '99999'])
            assert.deepEqual(
                validateBusiness({ monthly_hours: bad }).errors.map((e) => e.field),
                ['monthly_hours'],
                bad
            );
    });
});

describe('validateBusiness: invoice currency (CLD-035)', () => {
    it('takes a listed currency, keeps the current one when the form sends none, and refuses others', () => {
        assert.equal(validateBusiness({ invoice_currency: 'EUR' }).data.invoiceCurrency, 'EUR');
        assert.equal(validateBusiness({}, { currentCurrency: 'CAD' }).data.invoiceCurrency, 'CAD');
        assert.equal(validateBusiness({}).data.invoiceCurrency, 'USD');
        for (const bad of ['eur', 'XYZ', '', 'USD '.repeat(2)])
            assert.deepEqual(
                validateBusiness({ invoice_currency: bad }).errors.map((e) => e.field),
                ['invoice_currency'],
                bad
            );
    });
});
