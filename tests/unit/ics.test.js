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
        assert.ok(all.includes('DTSTAMP:20261201T102030Z'));
        assert.ok(all.includes('SUMMARY:Cake tasting'));
        assert.ok(all.includes('DTSTART:20270612T150000'), 'local wall-clock time, as the app shows it');
        assert.ok(all.includes('DTEND:20270612T163000'));
        assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
        assert.doesNotMatch(ics.replaceAll('\r\n', ''), /\n/, 'no bare newlines');
    });

    it('without an end time it lasts an hour, even past midnight', () => {
        const all = lines(buildIcs({ ...base, starts_at: '23:30' }, { now: NOW }));
        assert.ok(all.includes('DTSTART:20270612T233000'));
        assert.ok(all.includes('DTEND:20270613T003000'));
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

    it('folds lines longer than 75 bytes without splitting a character', () => {
        const ics = buildIcs({ ...base, title: 'Dégustation '.repeat(20) }, { now: NOW });
        for (const line of lines(ics)) assert.ok(Buffer.byteLength(line) <= 75, line);
        const unfolded = ics.replaceAll('\r\n ', '');
        assert.ok(unfolded.includes(`SUMMARY:${'Dégustation '.repeat(20)}`));
    });
});
