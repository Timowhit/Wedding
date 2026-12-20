import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildReminderMessage, windowDays } from '../../src/services/reminders.js';

describe('reminder email: appointments', () => {
    const user = {
        id: '00000000-0000-4000-8000-000000000001',
        email: 'a@example.com',
        language: 'en',
        account_type: 'couple'
    };
    const wedding = (appointments) => ({
        id: 'w',
        name: 'Ana & Luis',
        payments: [],
        tasks: [],
        decisions: [],
        appointments,
        hotels: []
    });

    it('lists a vendor hold that is ending, and one that has ended, under its own heading (CLD-006)', () => {
        const { text } = buildReminderMessage(user, [
            {
                ...wedding([]),
                holds: [
                    { name: 'Late Cakes', hold_until: new Date('2027-03-01T00:00:00Z'), ended: true },
                    { name: 'Soon Band', hold_until: new Date('2027-03-18T00:00:00Z'), ended: false }
                ]
            }
        ]);
        assert.match(text, /Vendor holds/);
        assert.match(
            text,
            /Late Cakes held your date until .*March 1, 2027: book them or update their availability \(overdue\)/
        );
        assert.match(text, /Soon Band holds your date until .*March 18, 2027: book them or let it go/);
    });

    it('lists each appointment with its day, time and place, under its own heading', () => {
        const { text, html } = buildReminderMessage(user, [
            wedding([
                {
                    title: 'Menu tasting',
                    starts_on: new Date('2027-03-04T00:00:00Z'),
                    starts_at: '14:30',
                    location: 'Riverside'
                },
                { title: 'Dress fitting', starts_on: new Date('2027-03-05T00:00:00Z'), starts_at: null, location: null }
            ])
        ]);
        assert.match(text, /Appointments/);
        assert.match(text, /- Menu tasting, .*2027 at 2:30 PM, Riverside/);
        assert.match(text, /- Dress fitting, Friday, March 5, 2027\n/);
        assert.match(html, /Menu tasting/);
    });
});

describe('reminder email: invoices', () => {
    it('lists an installment still owed, with its invoice number, and marks it overdue', () => {
        const { text } = buildReminderMessage(
            {
                id: '00000000-0000-4000-8000-000000000002',
                email: 'c@example.com',
                language: 'en',
                account_type: 'couple'
            },
            [
                {
                    id: 'w',
                    name: 'Cora & Ben',
                    payments: [],
                    tasks: [],
                    decisions: [],
                    appointments: [],
                    hotels: [],
                    invoices: [
                        {
                            number: 'INV-0001',
                            title: 'Planning',
                            label: 'Deposit',
                            owed: 600,
                            due_on: '2027-01-15',
                            overdue: true
                        }
                    ]
                }
            ]
        );
        assert.match(text, /Invoices/);
        assert.match(text, /- INV-0001: Deposit, \$600\.00, due Friday, January 15, 2027 \(overdue\)/);
    });
});

describe('reminder window (CLD-004)', () => {
    it('daily looks the chosen number of days ahead', () => {
        assert.equal(windowDays({ reminder_days: 7, reminder_frequency: 'daily' }, '2027-03-15'), 7);
        assert.equal(windowDays({ reminder_days: 1, reminder_frequency: 'daily' }, '2027-03-15'), 1);
        assert.equal(windowDays({}, '2027-03-15'), 7, 'the default');
    });

    it('weekly stops the day before the next weekly email starts', () => {
        assert.equal(
            windowDays({ reminder_days: 7, reminder_frequency: 'weekly' }, '2027-03-15'),
            6,
            'Monday to Sunday'
        );
        assert.equal(
            windowDays({ reminder_days: 7, reminder_frequency: 'weekly' }, '2027-03-16'),
            5,
            'caught up Tuesday'
        );
        assert.equal(
            windowDays({ reminder_days: 7, reminder_frequency: 'weekly' }, '2027-03-21'),
            0,
            'caught up Sunday'
        );
        assert.equal(windowDays({ reminder_days: 14, reminder_frequency: 'weekly' }, '2027-03-15'), 13);
    });
});
