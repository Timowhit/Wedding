import { TRIAL_SOON_WEDDING_DAYS_AHEAD, TRIAL_WEDDING_DAYS_AHEAD } from '../constants.js';
import { dueDateFrom } from '../validators/templates.js';
import { availableStarters } from './automation-starters.js';
import { exampleTasks } from './example-tasks.js';

const EXAMPLE_BUDGET = 25000;
const SECOND_EXAMPLE_BUDGET = 40000;
// Names of people and businesses are the same in every language; everything else is translated.
const EXAMPLE_GUESTS = Object.freeze([
    { name: 'Ana Martínez', rsvp: 'Confirmed' },
    { name: 'Sam Lee', rsvp: 'Pending' },
    { name: 'Priya Shah', rsvp: 'Confirmed' },
    { name: 'Tom Becker', rsvp: 'Declined' },
    { name: 'Léa Dubois', rsvp: 'Pending' }
]);
const SECOND_EXAMPLE_GUESTS = Object.freeze([
    { name: 'Marta Silva', rsvp: 'Pending' },
    { name: 'David Okafor', rsvp: 'Confirmed' },
    { name: 'Chloé Martin', rsvp: 'Pending' }
]);
// The wedding whose photographer is still to be booked, so the example automation can be seen working.
const SOON_WEDDING_NAME = 'Maya & Jordan';
const LATER_WEDDING_NAME = 'Elena & Marc';
// The ready-made automation (AUTOMATION_STARTERS) a planner's trial has turned on.
const EXAMPLE_STARTER = 'photographer';
const EXAMPLE_FEE = Object.freeze({ deposit: 1500, balance: 1700, depositDueDays: 7, balanceDaysBefore: 14 });

// When each example lead marries, and when the second one is due a follow-up (the first is due today).
const LEAD_WEDDING_DAYS_AHEAD = Object.freeze([300, 400]);
const LEAD_FOLLOW_UP_DAYS = 3;

/** The date a number of days after another one. */
const daysAfter = (iso, days) => dueDateFrom(iso, -days);

/**
 * What a trial wedding is filled with, in the visitor's language.
 * @param {(key: string) => string} t
 * @param {string} weddingIso - YYYY-MM-DD
 * @param {string} today - YYYY-MM-DD
 * @returns {{tasks: Array<object>, budget: number, expenses: Array<object>, guests: Array<object>, schedule: Array<object>}}
 */
const weddingExamples = (t, weddingIso, today) => ({
    tasks: exampleTasks(t, weddingIso, today),
    budget: EXAMPLE_BUDGET,
    expenses: [
        { name: t('trial.example.venueDeposit'), category: 'Venue', amount: 3000 },
        { name: t('trial.example.photoDeposit'), category: 'Photography', amount: 800 },
        { name: t('trial.example.invitations'), category: 'Invitations', amount: 350 }
    ],
    guests: EXAMPLE_GUESTS,
    schedule: [
        { startsAt: '15:00', title: t('trial.example.ceremony'), location: t('trial.example.garden') },
        { startsAt: '16:00', title: t('trial.example.photos'), location: t('trial.example.garden') },
        { startsAt: '17:30', title: t('trial.example.dinner'), location: t('trial.example.hall') },
        { startsAt: '21:00', title: t('trial.example.firstDance'), location: t('trial.example.hall') }
    ]
});

/** The fields every example vendor and lead leaves empty: no address or number that could be real. */
const vendor = (name, category, status) => ({
    name,
    category,
    status,
    phone: null,
    email: null,
    website: null,
    notes: null
});
const lead = (values) => ({ email: null, phone: null, source: null, notes: null, followUpOn: null, ...values });

/**
 * What a planner's trial is filled with (REQ-114): two client weddings, an invoice on the first
 * (without payments, so it can be deleted if the planner signs up), leads and one automation.
 * @param {(key: string) => string} t
 * @param {string} today - YYYY-MM-DD
 * @returns {{weddings: Array<{name: string, weddingDate: string, examples: object, vendors: Array<object>, invoice: object|null}>, leads: Array<object>, automation: object}}
 */
const plannerExamples = (t, today) => {
    const soon = daysAfter(today, TRIAL_SOON_WEDDING_DAYS_AHEAD);
    const later = daysAfter(today, TRIAL_WEDDING_DAYS_AHEAD);
    const soonExamples = weddingExamples(t, soon, today);
    return {
        weddings: [
            {
                name: SOON_WEDDING_NAME,
                weddingDate: soon,
                // Its venue is booked already, so the first example task (book the venue) is left out.
                examples: { ...soonExamples, tasks: soonExamples.tasks.slice(1) },
                vendors: [
                    vendor('Rosewood Barn', 'Venue', 'Booked'),
                    vendor('Studio Lumière', 'Photographer', 'Contacted')
                ],
                invoice: {
                    title: t('trial.example.fullPlanning'),
                    issuedOn: today,
                    dueOn: null,
                    notes: null,
                    line: {
                        description: t('trial.example.fullPlanningLine'),
                        quantity: 1,
                        unitPrice: EXAMPLE_FEE.deposit + EXAMPLE_FEE.balance
                    },
                    installments: [
                        {
                            label: t('trial.example.deposit'),
                            amount: EXAMPLE_FEE.deposit,
                            dueOn: daysAfter(today, EXAMPLE_FEE.depositDueDays)
                        },
                        {
                            label: t('trial.example.balance'),
                            amount: EXAMPLE_FEE.balance,
                            dueOn: dueDateFrom(soon, EXAMPLE_FEE.balanceDaysBefore)
                        }
                    ]
                }
            },
            {
                name: LATER_WEDDING_NAME,
                weddingDate: later,
                examples: {
                    ...weddingExamples(t, later, today),
                    budget: SECOND_EXAMPLE_BUDGET,
                    guests: SECOND_EXAMPLE_GUESTS
                },
                vendors: [vendor('Villa Serena', 'Venue', 'Contacted')],
                invoice: null
            }
        ],
        leads: [
            lead({
                name: 'Nora & Felix',
                weddingDate: daysAfter(today, LEAD_WEDDING_DAYS_AHEAD[0]),
                guests: 90,
                budget: 30000,
                source: 'Instagram',
                stage: 'inquiry',
                followUpOn: today
            }),
            lead({
                name: 'Isabel & Theo',
                weddingDate: daysAfter(today, LEAD_WEDDING_DAYS_AHEAD[1]),
                guests: 140,
                budget: 55000,
                source: t('trial.example.weddingFair'),
                stage: 'proposal',
                followUpOn: daysAfter(today, LEAD_FOLLOW_UP_DAYS)
            })
        ],
        automation: availableStarters(t, []).find(({ id }) => id === EXAMPLE_STARTER)
    };
};

export { SOON_WEDDING_NAME, plannerExamples, weddingExamples };
