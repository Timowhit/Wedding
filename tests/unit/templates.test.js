import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    checklistItemsFrom,
    daysBefore,
    dependencyPairsOf,
    dueDateFrom,
    normaliseChecklistItems,
    normaliseScheduleItems,
    scheduleItemsFrom,
    validateChecklistTemplate,
    validateTemplateName
} from '../../src/validators/templates.js';

describe('template helpers', () => {
    it('daysBefore and dueDateFrom round-trip across month ends', () => {
        assert.equal(daysBefore('2027-03-31', '2026-12-31'), 90);
        assert.equal(dueDateFrom('2027-03-31', 90), '2026-12-31');
        assert.equal(daysBefore('2027-03-14', '2027-03-14'), 0);
        assert.equal(daysBefore('2027-03-14', '2027-03-20'), -6, 'after the wedding');
        assert.equal(dueDateFrom('2027-03-14', -6), '2027-03-20');
        // Across a DST change (US, 14 March 2027) the count stays in whole days.
        assert.equal(daysBefore('2027-03-15', '2027-03-13'), 2);
        assert.equal(dueDateFrom('2028-03-01', 1), '2028-02-29');
    });

    it('dates outside 1900-2100 or absurd day counts give no due date', () => {
        assert.equal(dueDateFrom('2026-06-01', 1e9), null);
        assert.equal(dueDateFrom('2026-06-01', -3000000), null);
        assert.equal(dueDateFrom('1900-06-01', 365), null, 'would land in 1899');
    });

    it('null when either date is missing', () => {
        assert.equal(daysBefore(null, '2027-01-01'), null);
        assert.equal(daysBefore('2027-01-01', null), null);
        assert.equal(dueDateFrom(null, 30), null);
        assert.equal(dueDateFrom('2027-01-01', null), null);
    });

    it('checklistItemsFrom keeps text, category and days before', () => {
        const tasks = [
            { text: 'Book the venue', category: 'Venue', due_date: new Date(2026, 2, 14), done: true },
            { text: 'Send invitations', category: 'Invitations', due_date: null, done: false }
        ];
        assert.deepEqual(checklistItemsFrom(tasks, '2027-03-14'), [
            { text: 'Book the venue', category: 'Venue', daysBefore: 365 },
            { text: 'Send invitations', category: 'Invitations', daysBefore: null }
        ]);
        assert.deepEqual(checklistItemsFrom(tasks, null)[0].daysBefore, null);
    });

    it('scheduleItemsFrom drops vendor and contact', () => {
        const [item] = scheduleItemsFrom([
            {
                starts_at: '15:30',
                ends_at: '16:00',
                title: 'Ceremony',
                location: 'Garden',
                vendor_id: 'x',
                vendor_name: 'DJ Nova',
                contact: '555',
                notes: 'Chairs by 15:00',
                contingency: 'Barn if rain'
            }
        ]);
        assert.deepEqual(item, {
            phase: 'event',
            startsAt: '15:30',
            endsAt: '16:00',
            title: 'Ceremony',
            location: 'Garden',
            notes: 'Chairs by 15:00',
            contingency: 'Barn if rain'
        });
    });

    it('a checklist template keeps what each task waits for, by text (CLD-072)', () => {
        const tasks = [
            { id: 'a', text: 'Book venue', category: 'Venue', due_date: null, depends_on: [] },
            { id: 'b', text: 'Send invitations', category: 'Stationery', due_date: null, depends_on: ['a', 'gone'] }
        ];
        const items = checklistItemsFrom(tasks, null);
        assert.equal('waitsFor' in items[0], false, 'a task that waits for nothing stores no list');
        assert.deepEqual(items[1].waitsFor, ['Book venue'], 'a link to a task not in the list is dropped');

        const stored = normaliseChecklistItems([
            ...items,
            { text: 'Loop', category: 'Other', waitsFor: ['Loop', 'Not here', 42, '  Book venue  '] },
            { text: 'Odd', category: 'Other', waitsFor: 'Book venue' }
        ]);
        assert.deepEqual(
            stored.map((item) => item.waitsFor),
            [[], ['Book venue'], ['Loop', 'Not here', 'Book venue'], []]
        );
        assert.deepEqual(dependencyPairsOf(stored), [
            ['Send invitations', 'Book venue'],
            ['Loop', 'Book venue']
        ]);
    });

    it('normalisers skip broken items and map unknown categories', () => {
        assert.deepEqual(
            normaliseChecklistItems([
                { text: 'Ok', category: 'Venue', daysBefore: 10 },
                { text: 'Old category', category: 'Fireworks', daysBefore: 'x' },
                { text: '', category: 'Venue' },
                null,
                'nonsense'
            ]),
            [
                { text: 'Ok', category: 'Venue', daysBefore: 10, waitsFor: [] },
                { text: 'Old category', category: 'Other', daysBefore: null, waitsFor: [] }
            ]
        );
        assert.deepEqual(normaliseChecklistItems('not an array'), []);
        assert.deepEqual(
            normaliseScheduleItems([
                { startsAt: '25:00', title: 'Bad time' },
                { startsAt: '09:00', endsAt: 'nope', title: 'Hair' },
                { startsAt: '10:00' }
            ]),
            [
                {
                    phase: 'event',
                    startsAt: '09:00',
                    endsAt: null,
                    title: 'Hair',
                    location: null,
                    notes: null,
                    contingency: null
                }
            ]
        );
        assert.deepEqual(
            normaliseScheduleItems([
                { phase: 'setup', startsAt: '12:00', title: 'Chairs' },
                { phase: 'teardown', startsAt: '23:30', title: 'Load the van' },
                { phase: 'backstage', startsAt: '13:00', title: 'Unknown part' }
            ]).map((item) => item.phase),
            ['setup', 'teardown', 'event'],
            'a part of the day that does not exist becomes the event itself'
        );
    });

    it('the editor reads its rows, drops empty ones and keeps links through a rewording (REQ-103)', () => {
        const stored = normaliseChecklistItems([
            { text: 'Book venue', category: 'Venue', daysBefore: 200 },
            { text: 'Tasting', category: 'Catering', daysBefore: 60 },
            { text: 'Invitations', category: 'Invitations', waitsFor: ['Book venue', 'Tasting'] }
        ]);
        const { data, errors } = validateChecklistTemplate(
            {
                name: ' Garden ',
                q0_text: 'Sign the venue',
                q0_category: 'Venue',
                q0_days: '180',
                q0_was: 'Book venue',
                // The tasting was removed (q1 is gone); the order changed.
                q2_text: 'Thank-you notes',
                q2_category: 'Fireworks',
                q2_days: '-7',
                q2_was: '',
                q3_text: 'Invitations',
                q3_category: 'Invitations',
                q3_days: '',
                q3_was: 'Invitations',
                q4_text: '  ',
                q4_category: 'Other',
                q4_days: '',
                q4_was: ''
            },
            stored
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data, {
            name: 'Garden',
            items: [
                { text: 'Sign the venue', category: 'Venue', daysBefore: 180 },
                { text: 'Thank-you notes', category: 'Other', daysBefore: -7 },
                {
                    text: 'Invitations',
                    category: 'Invitations',
                    daysBefore: null,
                    waitsFor: ['Sign the venue']
                }
            ]
        });
    });

    it('the editor refuses repeated, missing, overlong and badly dated tasks (REQ-103)', () => {
        const keys = (body) => validateChecklistTemplate({ name: 'A', ...body }).errors.map((e) => [e.field, e.key]);
        assert.deepEqual(keys({}), [['q0_text', 'templates.needTask']]);
        assert.deepEqual(keys({ q0_text: 'Same', q1_text: 'Same' }), [['q1_text', 'templates.duplicateTask']]);
        assert.deepEqual(keys({ q0_text: '', q0_days: '5' }), [['q0_text', 'validation.required']]);
        assert.deepEqual(keys({ q0_text: 'x'.repeat(501) }), [['q0_text', 'validation.tooLong']]);
        for (const days of ['1.5', 'soon', '3651', '-3651', '99999'])
            assert.deepEqual(keys({ q0_text: 'A', q0_days: days }), [['q0_days', 'templates.badDays']], days);
        const many = Object.fromEntries(Array.from({ length: 301 }, (_, i) => [`q${i}_text`, `Task ${i}`]));
        assert.deepEqual(keys(many), [['q0_text', 'templates.tooManyItems']]);
        assert.deepEqual(keys({ q0_text: 'A', q303_text: 'B' }), [['q0_text', 'templates.tooManyItems']]);
    });

    it('template names are required and at most 120 characters', () => {
        assert.deepEqual(validateTemplateName({ name: '  Full service  ' }).data, { name: 'Full service' });
        assert.equal(validateTemplateName({ name: '' }).errors[0].key, 'validation.required');
        assert.equal(validateTemplateName({ name: 'x'.repeat(121) }).errors[0].key, 'validation.tooLong');
    });
});
