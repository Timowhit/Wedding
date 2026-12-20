import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs } from '../../src/utils/ics.js';

const NOW = new Date('2026-12-01T10:20:30Z');
const base = { id: 'a1b2', title: 'Cake tasting', starts_on: '2027-06-12', starts_at: null, ends_at: null };
const lines = (ics) => ics.split('\r\n');

describe('appointment .ics files', () => {
    it('is one VEVENT in a VCALENDAR, with CRLF line ends, a stable UID and a UTC stamp', () => {
        const ics = buildIcs({ ...base, starts_at: '15:00', ends_at: '16:30' }, { now: NOW });
        const all = lines(ics);
        assert.equal(all[0], 'BEGIN:VCALENDAR');
        assert.ok(all.includes('VERSION:2.0'));
        assert.ok(all.includes('BEGIN:VEVENT'));
        assert.ok(all.includes('UID:a1b2@forever-planner'));
        assert.ok(all.includes('X-WR-TIMEZONE:UTC'), 'names the zone, as a hint (CLD-012)');
        assert.ok(all.includes('DTSTAMP:20261201T102030Z'));
        assert.ok(all.includes('SUMMARY:Cake tasting'));
        assert.ok(all.includes('DTSTART:20270612T150000Z'), 'with no time zone given, times are UTC');
        assert.ok(all.includes('DTEND:20270612T163000Z'));
        assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
        assert.doesNotMatch(ics.replaceAll('\r\n', ''), /\n/, 'no bare newlines');
    });

    it('names the wedding’s zone while sending times in UTC (CLD-012)', () => {
        const all = lines(buildIcs({ ...base, starts_at: '15:00' }, { now: NOW, timeZone: 'Europe/Lisbon' }));
        assert.ok(all.includes('X-WR-TIMEZONE:Europe/Lisbon'));
        assert.ok(all.includes('DTSTART:20270612T140000Z'), 'still UTC: 15:00 in Lisbon summer time');
    });

    it('without an end time it lasts an hour, even past midnight', () => {
        const all = lines(buildIcs({ ...base, starts_at: '23:30' }, { now: NOW }));
        assert.ok(all.includes('DTSTART:20270612T233000Z'));
        assert.ok(all.includes('DTEND:20270613T003000Z'));
    });

    it('an end time earlier than the start ends the next day (CLD-002)', () => {
        const all = lines(buildIcs({ ...base, starts_at: '22:00', ends_at: '00:30' }, { now: NOW }));
        assert.ok(all.includes('DTSTART:20270612T220000Z'));
        assert.ok(all.includes('DTEND:20270613T003000Z'));
    });

    it('past midnight in the wedding’s time zone, across year ends and daylight-saving changes', () => {
        const zoned = (starts_on, starts_at, ends_at, timeZone) =>
            lines(buildIcs({ ...base, starts_on, starts_at, ends_at }, { now: NOW, timeZone }));
        // New Year's Eve in New York (UTC-5): the end is on 1 January.
        const newYear = zoned('2027-12-31', '22:00', '01:00', 'America/New_York');
        assert.ok(newYear.includes('DTSTART:20280101T030000Z'));
        assert.ok(newYear.includes('DTEND:20280101T060000Z'));
        // Clocks go back at 2 AM on 7 November 2027: 10 PM EDT to 1:30 AM EDT (first 1:30).
        const fallBack = zoned('2027-11-06', '22:00', '01:30', 'America/New_York');
        assert.ok(fallBack.includes('DTSTART:20271107T020000Z'));
        assert.ok(fallBack.includes('DTEND:20271107T053000Z'));
        // Clocks go forward at 2 AM on 14 March 2027: 11 PM EST to 3 AM EDT is three real hours.
        const springForward = zoned('2027-03-13', '23:00', '03:00', 'America/New_York');
        assert.ok(springForward.includes('DTSTART:20270314T040000Z'));
        assert.ok(springForward.includes('DTEND:20270314T070000Z'));
        // East of UTC the whole evening is the previous UTC day: 9 PM to 12:30 AM in Tokyo (UTC+9).
        const tokyo = zoned('2027-06-12', '21:00', '00:30', 'Asia/Tokyo');
        assert.ok(tokyo.includes('DTSTART:20270612T120000Z'));
        assert.ok(tokyo.includes('DTEND:20270612T153000Z'));
    });

    it('without a time it is an all-day event', () => {
        const all = lines(buildIcs(base, { now: NOW }));
        assert.ok(all.includes('DTSTART;VALUE=DATE:20270612'));
        assert.ok(all.includes('DTEND;VALUE=DATE:20270613'));
    });

    it('escapes commas, semicolons, backslashes and new lines', () => {
        const ics = buildIcs(
            { ...base, title: 'Cake, cookies; pie', location: 'C:\\Bakery' },
            { now: NOW, description: 'Line one\nLine two' }
        );
        const all = lines(ics);
        assert.ok(all.includes('SUMMARY:Cake\\, cookies\\; pie'));
        assert.ok(all.includes('LOCATION:C:\\\\Bakery'));
        assert.ok(all.includes('DESCRIPTION:Line one\\nLine two'));
    });

    it('times are the wedding’s wall-clock time, sent as UTC so every calendar shows the right moment', () => {
        const summer = lines(
            buildIcs({ ...base, starts_at: '15:00', ends_at: '16:30' }, { now: NOW, timeZone: 'America/New_York' })
        );
        assert.ok(summer.includes('DTSTART:20270612T190000Z'));
        assert.ok(summer.includes('DTEND:20270612T203000Z'));
        const winter = lines(
            buildIcs(
                { ...base, starts_on: '2027-01-10', starts_at: '15:00' },
                { now: NOW, timeZone: 'America/New_York' }
            )
        );
        assert.ok(winter.includes('DTSTART:20270110T200000Z'));
        const allDay = lines(buildIcs(base, { now: NOW, timeZone: 'America/New_York' }));
        assert.ok(allDay.includes('DTSTART;VALUE=DATE:20270612'), 'all-day events stay dates');
    });

    it('an edited appointment has a higher SEQUENCE and a LAST-MODIFIED, so calendars take the change', () => {
        const created = new Date('2026-11-01T00:00:00Z');
        const first = lines(buildIcs({ ...base, created_at: created, updated_at: created }, { now: NOW }));
        assert.ok(first.includes('SEQUENCE:0'));
        const edited = lines(
            buildIcs({ ...base, created_at: created, updated_at: new Date('2026-11-01T00:10:00Z') }, { now: NOW })
        );
        assert.ok(edited.includes('SEQUENCE:600'));
        assert.ok(edited.includes('LAST-MODIFIED:20261101T001000Z'));
    });

    it('drops control characters that strict calendars refuse, keeping tabs', () => {
        const all = lines(buildIcs({ ...base, title: 'Cake\u0000\u0007\ttasting' }, { now: NOW }));
        assert.ok(all.includes('SUMMARY:Cake\ttasting'));
    });

    it('folds lines longer than 75 bytes without splitting a character', () => {
        const ics = buildIcs({ ...base, title: 'Dégustation '.repeat(20) }, { now: NOW });
        for (const line of lines(ics)) assert.ok(Buffer.byteLength(line) <= 75, line);
        const unfolded = ics.replaceAll('\r\n ', '');
        assert.ok(unfolded.includes(`SUMMARY:${'Dégustation '.repeat(20)}`));
    });
});

describe('calendar feeds', () => {
    it('hold one VEVENT per event, each with its own UID, in a named calendar', async () => {
        const { buildCalendarFeed } = await import('../../src/utils/ics.js');
        const ics = buildCalendarFeed(
            [
                { uid: 'wedding-w1', title: 'Wedding day: Ana', starts_on: '2027-06-12' },
                {
                    uid: 'appointment-a1',
                    title: 'Cake tasting',
                    starts_on: '2027-03-22',
                    starts_at: '15:00',
                    ends_at: '16:00',
                    location: 'Bakery',
                    url: 'https://example.com/calendar'
                }
            ],
            { name: 'Forever Planner', now: NOW }
        );
        const all = lines(ics);
        assert.equal(all[0], 'BEGIN:VCALENDAR');
        assert.ok(all.includes('X-WR-CALNAME:Forever Planner'));
        assert.ok(all.includes('X-WR-TIMEZONE:UTC'));
        assert.equal(all.filter((line) => line === 'BEGIN:VEVENT').length, 2);
        assert.ok(all.includes('UID:wedding-w1@forever-planner'));
        assert.ok(all.includes('UID:appointment-a1@forever-planner'));
        assert.ok(all.includes('DTSTART;VALUE=DATE:20270612'));
        assert.ok(all.includes('DTSTART:20270322T150000Z'));
        assert.ok(all.includes('URL:https://example.com/calendar'));
        assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
    });

    it('an event naming its own zone keeps it; the others use the feed’s zone (CLD-082)', async () => {
        const { buildCalendarFeed } = await import('../../src/utils/ics.js');
        const event = (uid, timeZone) => ({ uid, title: uid, starts_on: '2027-11-07', starts_at: '01:30', timeZone });
        const all = lines(
            buildCalendarFeed([event('ny'), event('tokyo', 'Asia/Tokyo')], {
                name: 'Mine',
                now: NOW,
                timeZone: 'America/New_York'
            })
        );
        // 1:30 AM on the night New York's clocks go back is the first (daylight) 1:30, at UTC-4.
        assert.ok(all.includes('DTSTART:20271107T053000Z'));
        assert.ok(all.includes('DTSTART:20271106T163000Z'), 'Tokyo is UTC+9 and the day before in UTC');
    });

    it('is a valid empty calendar with no events', async () => {
        const { buildCalendarFeed } = await import('../../src/utils/ics.js');
        const all = lines(buildCalendarFeed([], { name: 'Mine', now: NOW }));
        assert.ok(all.includes('BEGIN:VCALENDAR') && all.includes('END:VCALENDAR'));
        assert.ok(!all.includes('BEGIN:VEVENT'));
    });
});
