import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildReminderMessage } from '../../src/services/reminders.js';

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
