import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { hashPassword, needsRehash, verifyPassword } from '../../src/utils/password.js';
import { isLocalPath, isSafeReturnPath } from '../../src/utils/session.js';
import {
    daysUntil,
    formatCurrency,
    formatDate,
    formatPercent,
    formatShortDate,
    toIsoDate
} from '../../src/utils/format.js';
import { emphasize, fieldState, mailtoHref } from '../../src/utils/view-helpers.js';
import { escapeHtml } from '../../src/services/email.js';
import {
    canonicalTimeZone,
    isValidTimeZone,
    timeOfDay,
    timeZoneNames,
    todayIso,
    weddingNow,
    weddingTimeZone,
    weddingToday,
    zoneDayOf,
    zoneDays
} from '../../src/utils/today.js';
import { groupByPhase } from '../../src/utils/schedule-phases.js';

describe('password hashing', () => {
    it('round-trips scrypt hashes and salts each one', async () => {
        const a = await hashPassword('correct horse');
        const b = await hashPassword('correct horse');
        assert.notEqual(a, b);
        assert.ok(await verifyPassword('correct horse', a));
        assert.ok(!(await verifyPassword('wrong horse', a)));
        assert.ok(!needsRehash(a));
    });

    it('still verifies legacy bcrypt hashes and flags them for rehashing', async () => {
        const legacy = await bcrypt.hash('old password', 4);
        assert.ok(needsRehash(legacy));
        assert.ok(await verifyPassword('old password', legacy));
        assert.ok(!(await verifyPassword('other', legacy)));
    });

    it('rejects missing or malformed hashes without throwing', async () => {
        assert.ok(!(await verifyPassword('x', null)));
        assert.ok(!(await verifyPassword('x', 'garbage')));
    });
});

describe('redirect safety', () => {
    it('only allows same-site paths', () => {
        assert.ok(isLocalPath('/guests?rsvp=Pending'));
        assert.ok(!isLocalPath('//evil.example'));
        assert.ok(!isLocalPath('/\\evil.example'));
        assert.ok(!isLocalPath('https://evil.example'));
        assert.ok(!isLocalPath(['/x']));
    });

    it('never returns to the auth pages after login', () => {
        assert.ok(isSafeReturnPath('/invite/abc'));
        assert.ok(!isSafeReturnPath('/login'));
        assert.ok(!isSafeReturnPath('/logout'));
    });
});

describe('formatting', () => {
    it('formats DATE values without timezone shifts', () => {
        const june13 = new Date(2026, 5, 13); // how pg returns a DATE: local midnight
        assert.equal(toIsoDate(june13), '2026-06-13');
        assert.equal(formatDate(june13, 'en'), 'Saturday, June 13, 2026');
        assert.match(formatDate('2026-06-13', 'es'), /13 de junio de 2026/);
        assert.equal(formatShortDate('2026-06-13', 'en'), 'Jun 13, 2026');
        assert.equal(formatShortDate('2026-06-13', 'es'), '13 jun 2026');
        assert.equal(formatShortDate(null, 'en'), '');
        assert.equal(formatDate(null, 'en'), '');
    });

    it('counts days until a date', () => {
        const today = new Date(2026, 5, 1, 23, 59);
        assert.equal(daysUntil('2026-06-13', today), 12);
        assert.equal(daysUntil('2026-06-01', today), 0);
        assert.equal(daysUntil('2026-05-31', today), -1);
        assert.equal(daysUntil(null, today), null);
    });

    it('counts days from a YYYY-MM-DD today, such as the wedding’s (CLD-082)', () => {
        assert.equal(daysUntil('2027-01-01', '2026-12-31'), 1, 'across a year end');
        assert.equal(daysUntil('2027-03-29', '2027-03-27'), 2, 'across a daylight saving change');
        assert.equal(daysUntil('2026-12-31', '2027-01-01'), -1);
    });

    it('formats currency from pg NUMERIC strings', () => {
        assert.equal(formatCurrency('1250.5', 'en'), '$1,250.50');
        // An invoice's own currency (CLD-035); no currency still means US dollars.
        assert.equal(formatCurrency('1250.5', 'en', 'EUR'), '€1,250.50');
        assert.equal(formatCurrency(10, 'pt', 'BRL'), 'R$\u00a010,00');
        assert.equal(formatCurrency(10, 'en', null), '$10.00');
    });

    it('formats a percentage with up to three decimals and no trailing zeros (CLD-035)', () => {
        assert.equal(formatPercent('10.00', 'en'), '10');
        assert.equal(formatPercent('12.50', 'en'), '12.5');
        assert.equal(formatPercent('8.875', 'fr'), '8,875');
    });
});

describe('view helpers', () => {
    it('emphasize escapes before adding <em>', () => {
        assert.equal(emphasize('*Our* <b>day</b>'), '<em>Our</em> &lt;b&gt;day&lt;/b&gt;');
    });

    it('fieldState marks only fields with errors and merges hint ids', () => {
        const errors = [{ field: 'email', key: 'validation.email' }];
        assert.equal(fieldState(errors, 'email'), 'aria-invalid="true" aria-describedby="form-errors"');
        assert.equal(fieldState(errors, 'name'), '');
        assert.equal(fieldState([], 'password', 'form-errors', 'hint'), 'aria-describedby="hint"');
    });

    it('email escaping covers attribute-breaking characters', () => {
        assert.equal(escapeHtml(`"><img src=x onerror='a'>&`), '&quot;&gt;&lt;img src=x onerror=&#39;a&#39;&gt;&amp;');
    });

    it('mailtoHref keeps an address from adding recipients, text or escapes (CLD-027)', () => {
        assert.equal(mailtoHref('sam@example.com'), 'mailto:sam@example.com');
        assert.equal(mailtoHref('a@b.co?bcc=x@y.z&body=hi'), 'mailto:a@b.co%3Fbcc=x@y.z%26body=hi');
        assert.equal(mailtoHref('a%3F@b.co#x'), 'mailto:a%253F@b.co%23x', 'a % is encoded once, never decoded');
    });
});

describe('timeOfDay', () => {
    it('is the wall-clock time of a moment in a zone, as 24-hour HH:MM', () => {
        const moment = '2027-06-12T23:05:00Z';
        assert.equal(timeOfDay(moment, 'America/New_York'), '19:05');
        assert.equal(timeOfDay(moment, 'Pacific/Auckland'), '11:05', 'the next day there');
        assert.equal(timeOfDay(new Date('2027-06-12T04:00:00Z'), 'UTC'), '04:00');
        assert.equal(timeOfDay('2027-06-13T04:00:00Z', 'America/New_York'), '00:00', 'midnight is 00, not 24');
        assert.equal(timeOfDay(moment, 'Not/AZone'), '23:05', 'an unknown zone falls back to UTC');
    });
});

describe('weddingNow', () => {
    it('gives the date and time of day where the wedding is (CLD-003)', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-01T03:30:00Z') });
        assert.deepEqual(weddingNow({ time_zone: 'America/New_York' }), { today: '2027-02-28', time: '22:30' });
        assert.deepEqual(weddingNow({ time_zone: 'Asia/Kolkata' }), { today: '2027-03-01', time: '09:00' });
    });
});

describe('todayIso', () => {
    it('uses the configured time zone', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-01T03:00:00Z') });
        assert.equal(todayIso('America/New_York'), '2027-02-28');
        assert.equal(todayIso('UTC'), '2027-03-01');
    });

    it('falls back to UTC on a bad zone', (t) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-03-01T03:00:00Z') });
        assert.equal(todayIso('Not/AZone'), '2027-03-01');
        assert.equal(isValidTimeZone('Not/AZone'), false);
        assert.equal(isValidTimeZone('Europe/Madrid'), true);
    });
});

describe('wedding time zones (CLD-082)', () => {
    const withAppZone = (t, zone) => {
        const saved = process.env.APP_TIME_ZONE;
        process.env.APP_TIME_ZONE = zone;
        t.after(() => {
            if (saved === undefined) delete process.env.APP_TIME_ZONE;
            else process.env.APP_TIME_ZONE = saved;
        });
    };

    it('a wedding without its own zone, or with one this runtime does not know, uses the app zone', (t) => {
        withAppZone(t, 'America/Denver');
        assert.equal(weddingTimeZone({ time_zone: null }), 'America/Denver');
        assert.equal(weddingTimeZone(null), 'America/Denver');
        assert.equal(weddingTimeZone({ time_zone: 'Gone/Zone' }), 'America/Denver');
        assert.equal(weddingTimeZone({ time_zone: 'Asia/Tokyo' }), 'Asia/Tokyo');
        withAppZone(t, 'Not/AZone');
        assert.equal(weddingTimeZone({ time_zone: null }), 'UTC');
    });

    it('today differs between weddings either side of midnight', (t) => {
        withAppZone(t, 'UTC');
        // 10:30 UTC on New Year's Eve: 23:30 in Auckland, already New Year's Day in Kiritimati.
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T10:30:00Z') });
        assert.equal(weddingToday({ time_zone: 'Pacific/Auckland' }), '2026-12-31');
        assert.equal(weddingToday({ time_zone: 'Pacific/Kiritimati' }), '2027-01-01');
        assert.equal(weddingToday({ time_zone: null }), '2026-12-31');
        // Just after midnight in Lisbon on the night clocks go forward (01:00 UTC becomes 02:00 local).
        t.mock.timers.setTime(new Date('2027-03-28T00:30:00Z').getTime());
        assert.equal(weddingToday({ time_zone: 'Europe/Lisbon' }), '2027-03-28');
        assert.equal(weddingToday({ time_zone: 'America/Los_Angeles' }), '2027-03-27');
    });

    it('only named zones from the list are accepted, in their proper spelling', () => {
        assert.equal(canonicalTimeZone('europe/lisbon'), 'Europe/Lisbon');
        assert.equal(canonicalTimeZone('UTC'), 'UTC');
        assert.equal(canonicalTimeZone('+05:00'), null, 'a bare offset ignores daylight saving');
        assert.equal(canonicalTimeZone('Mars/Base'), null);
        assert.equal(canonicalTimeZone(''), null);
        assert.equal(canonicalTimeZone(undefined), null);
        const names = timeZoneNames();
        assert.ok(names.includes('UTC') && names.includes('America/New_York'));
        assert.deepEqual(names, [...names].sort());
    });

    it('views across weddings shift the app day to each wedding’s day (CLD-098)', (t) => {
        withAppZone(t, 'UTC');
        // 10:30 UTC: still the 31st in Auckland, already the 1st in Kiritimati, the 30th nowhere.
        t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-31T10:30:00Z') });
        const table = zoneDays(['Pacific/Kiritimati', 'Pacific/Auckland', null, 'Gone/Zone', 'Pacific/Kiritimati']);
        assert.deepEqual(table, {
            zones: ['Pacific/Kiritimati', 'Pacific/Auckland'],
            days: ['2027-01-01', '2026-12-31']
        });
        // A fixed day (a test, a job re-run) moves by the same amount, across a month end too.
        assert.deepEqual(zoneDays(['Pacific/Kiritimati', 'Pacific/Pago_Pago'], '2027-02-28').days, [
            '2027-03-01',
            '2027-02-27'
        ]);
        assert.equal(zoneDayOf(table, 'Pacific/Kiritimati', '2026-12-31'), '2027-01-01');
        assert.equal(zoneDayOf(table, null, '2026-12-31'), '2026-12-31', 'no zone: the app day');
        assert.equal(zoneDayOf(table, 'Gone/Zone', '2026-12-31'), '2026-12-31', 'unknown zone: the app day');
    });
});

describe('unsubscribe tokens', () => {
    it('verify only for their user', async () => {
        process.env.SESSION_SECRET ??= 'unit-test-secret-0123456789abcdef0123';
        const { isUnsubscribeToken, unsubscribeToken } = await import('../../src/utils/unsubscribe.js');
        const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
        const token = unsubscribeToken(a);
        assert.match(token, /^[0-9a-f]{64}$/);
        assert.equal(isUnsubscribeToken(a, token), true);
        assert.equal(isUnsubscribeToken(b, token), false);
        assert.equal(isUnsubscribeToken(a, token.slice(0, 63)), false);
        assert.equal(isUnsubscribeToken(a, undefined), false);
    });
});

describe('reminder job settings', () => {
    it('lists what is missing before anything is sent', async () => {
        const { reminderConfigProblems, exitCodeFor } = await import('../../src/services/reminder-config.js');
        assert.deepEqual(
            reminderConfigProblems({ SESSION_SECRET: 'x'.repeat(32), APP_URL: 'https://planner.example.com' }),
            []
        );
        assert.deepEqual(reminderConfigProblems({ SESSION_SECRET: 'short', APP_URL: '' }), [
            'SESSION_SECRET',
            'APP_URL'
        ]);
        assert.deepEqual(reminderConfigProblems({}), ['SESSION_SECRET', 'APP_URL']);
        assert.equal(exitCodeFor({ sent: 5, failed: 1 }), 0, 'one bad address is not a failed job');
        assert.equal(exitCodeFor({ sent: 0, failed: 3 }), 1, 'nothing could be sent');
        assert.equal(exitCodeFor({ sent: 0, failed: 0 }), 0);
    });
});

describe('groupByPhase', () => {
    it('lists setup, the event and teardown in that order, keeping each part in its own order', () => {
        const { headed, groups } = groupByPhase([
            { id: 'a', phase: 'event' },
            { id: 'b', phase: 'teardown' },
            { id: 'c', phase: 'setup' },
            { id: 'd', phase: 'event' }
        ]);
        assert.equal(headed, true);
        assert.deepEqual(
            groups.map((group) => [group.phase, group.items.map((item) => item.id)]),
            [
                ['setup', ['c']],
                ['event', ['a', 'd']],
                ['teardown', ['b']]
            ]
        );
    });

    it('a schedule of the event alone has no headings, and an empty one no groups', () => {
        assert.deepEqual(groupByPhase([{ id: 'a', phase: 'event' }]), {
            headed: false,
            groups: [{ phase: 'event', items: [{ id: 'a', phase: 'event' }] }]
        });
        assert.deepEqual(groupByPhase([]), { headed: false, groups: [] });
    });
});
