import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/**
 * Loads public/js/date-picker.js as the browser would, without a document (so only its pure
 * helpers run), and returns them. Results are copied into this realm for deepEqual.
 */
const load = () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../../public/js/date-picker.js', import.meta.url), 'utf8'), {
        window,
        Intl
    });
    const plain = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
    return Object.fromEntries(
        Object.entries(window.FPDatePicker).map(([name, value]) => [name, (...args) => plain(value(...args))])
    );
};
const picker = load();

describe('date picker helpers (public/js/date-picker.js, CLD-067)', () => {
    it('reads only real days written as YYYY-MM-DD', () => {
        assert.deepEqual(picker.parseDate('2026-12-07'), { year: 2026, month: 12, day: 7 });
        assert.deepEqual(picker.parseDate('2028-02-29'), { year: 2028, month: 2, day: 29 });
        for (const bad of ['', null, '2027-02-29', '2026-13-01', '2026-12-32', '12/07/2026', '2026-1-7', ' 2026-12-07'])
            assert.equal(picker.parseDate(bad), null, String(bad));
    });

    it('moves by days and months across month, year and leap-day boundaries', () => {
        assert.equal(picker.addDays('2026-12-31', 1), '2027-01-01');
        assert.equal(picker.addDays('2026-03-01', -1), '2026-02-28');
        assert.equal(picker.addDays('2028-03-01', -1), '2028-02-29');
        assert.equal(picker.addMonths('2027-01-31', 1), '2027-02-28');
        assert.equal(picker.addMonths('2028-01-31', 1), '2028-02-29');
        assert.equal(picker.addMonths('2026-12-15', 1), '2027-01-15');
        assert.equal(picker.addMonths('2027-01-15', -12), '2026-01-15');
        // Days in the 1900s and 2100 (the forms' min and max) are not shifted by Date's two-digit years.
        assert.equal(picker.addDays('1900-01-01', 1), '1900-01-02');
        assert.equal(picker.addMonths('2100-12-31', -1), '2100-11-30');
    });

    it('lays out six weeks starting on Sunday in English and Portuguese, Monday in Spanish and French', () => {
        assert.equal(picker.weekStart('en'), 0);
        assert.equal(picker.weekStart('pt'), 0);
        assert.equal(picker.weekStart('es'), 1);
        assert.equal(picker.weekStart('fr'), 1);
        const sunday = picker.monthGrid(2026, 12, 0);
        assert.equal(sunday.length, 42);
        assert.deepEqual(sunday[0], { iso: '2026-11-29', day: 29, inMonth: false });
        assert.deepEqual(sunday[2], { iso: '2026-12-01', day: 1, inMonth: true });
        assert.equal(sunday.filter((day) => day.inMonth).length, 31);
        const monday = picker.monthGrid(2026, 12, 1);
        assert.equal(monday[0].iso, '2026-11-30');
        assert.equal(monday[1].iso, '2026-12-01');
        // A month that starts on the first day of the week begins the grid with its own first day.
        assert.equal(picker.monthGrid(2026, 2, 0)[0].iso, '2026-02-01');
    });

    it('keeps days inside the field’s min and max', () => {
        assert.equal(picker.isAllowed('2026-12-07', '1900-01-01', '2100-12-31'), true);
        assert.equal(picker.isAllowed('1899-12-31', '1900-01-01', '2100-12-31'), false);
        assert.equal(picker.isAllowed('2101-01-01', '', '2100-12-31'), false);
        assert.equal(picker.isAllowed('2026-12-07', '', ''), true);
        assert.equal(picker.clampDate('1899-06-01', '1900-01-01', '2100-12-31'), '1900-01-01');
        assert.equal(picker.clampDate('2200-06-01', '1900-01-01', '2100-12-31'), '2100-12-31');
        assert.equal(picker.clampDate('2026-12-07', 'junk', ''), '2026-12-07');
    });

    it('reads and writes times as a time field takes them', () => {
        assert.deepEqual(picker.parseTime('07:05'), { hour: 7, minute: 5 });
        assert.deepEqual(picker.parseTime('23:59:30'), { hour: 23, minute: 59 });
        for (const bad of ['', '7:05', '24:00', '12:60', '07:05 PM']) assert.equal(picker.parseTime(bad), null, bad);
        assert.equal(picker.formatTime(0, 0), '00:00');
        assert.equal(picker.formatTime(19, 30), '19:30');
    });

    it('offers 12-hour clocks with AM and PM in English, 24-hour clocks otherwise', () => {
        assert.equal(picker.usesTwelveHours('en'), true);
        for (const lang of ['es', 'fr', 'pt']) assert.equal(picker.usesTwelveHours(lang), false, lang);
        const twelve = picker.hourChoices(true);
        assert.deepEqual(
            twelve.map((hour) => hour.label),
            ['12', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11']
        );
        assert.equal(twelve[0].value, 0);
        const day = picker.hourChoices(false);
        assert.equal(day.length, 24);
        assert.deepEqual([day[0].label, day[23].label], ['00', '23']);
    });

    it('turns 12 AM into midnight and 12 PM into noon', () => {
        assert.equal(picker.toDayHour(0, false), 0);
        assert.equal(picker.toDayHour(0, true), 12);
        assert.equal(picker.toDayHour(7, false), 7);
        assert.equal(picker.toDayHour(7, true), 19);
        assert.equal(picker.toDayHour(11, true), 23);
    });

    it('picks hours, minutes and AM/PM into one time, the same in every language (CLD-047)', () => {
        const empty = { hour: null, minute: null };
        // A minute picked first starts at midnight in both clocks: 12:30 AM in English, 00:30 otherwise.
        assert.deepEqual(picker.pickTime(empty, { minute: 30 }, true), { hour: 0, minute: 30 });
        assert.deepEqual(picker.pickTime(empty, { minute: 30 }, false), { hour: 0, minute: 30 });
        // An hour picked first is in the morning, with :00.
        assert.deepEqual(picker.pickTime(empty, { hour: 7 }, true), { hour: 7, minute: 0 });
        assert.deepEqual(picker.pickTime(empty, { hour: 19 }, false), { hour: 19, minute: 0 });
        // "12" is the first twelve-hour choice (value 0): 12 AM, then PM makes it noon.
        assert.deepEqual(picker.pickTime(empty, { hour: 0 }, true), { hour: 0, minute: 0 });
        assert.deepEqual(picker.pickTime({ hour: 0, minute: 0 }, { afternoon: true }, true), { hour: 12, minute: 0 });
        // Changing the hour keeps the period; changing the period keeps the hour.
        assert.deepEqual(picker.pickTime({ hour: 19, minute: 0 }, { hour: 9 }, true), { hour: 21, minute: 0 });
        assert.deepEqual(picker.pickTime({ hour: 7, minute: 15 }, { afternoon: true }, true), { hour: 19, minute: 15 });
        assert.deepEqual(picker.pickTime({ hour: 19, minute: 15 }, { afternoon: false }, true), {
            hour: 7,
            minute: 15
        });
        assert.deepEqual(picker.pickTime({ hour: 12, minute: 0 }, { afternoon: false }, true), { hour: 0, minute: 0 });
        // AM or PM picked first: 12 AM (midnight) or 12 PM (noon).
        assert.deepEqual(picker.pickTime(empty, { afternoon: false }, true), { hour: 0, minute: 0 });
        assert.deepEqual(picker.pickTime(empty, { afternoon: true }, true), { hour: 12, minute: 0 });
        // A minute keeps the hour already chosen.
        assert.deepEqual(picker.pickTime({ hour: 21, minute: 0 }, { minute: 45 }, true), { hour: 21, minute: 45 });
    });

    it('offers every fifth minute and keeps a saved minute between them', () => {
        const every5 = picker.minuteChoices(null, null);
        assert.equal(every5.length, 12);
        assert.deepEqual(every5.slice(0, 3), [0, 5, 10]);
        assert.deepEqual(picker.minuteChoices(null, 42).slice(8, 11), [40, 42, 45]);
        assert.deepEqual(picker.minuteChoices('900', null), [0, 15, 30, 45]);
        // A step under five minutes, or not a whole number of minutes, keeps the five-minute list.
        assert.equal(picker.minuteChoices('60', null).length, 12);
        assert.equal(picker.minuteChoices('90', null).length, 12);
    });

    it('names months, weekdays, days and periods in each language', () => {
        assert.equal(picker.monthTitle('en', 2026, 12), 'December 2026');
        assert.match(picker.monthTitle('es', 2026, 12), /^diciembre/);
        assert.match(picker.monthTitle('fr', 2026, 12), /^décembre/);
        assert.match(picker.monthTitle('pt', 2026, 12), /^dezembro/);
        assert.equal(picker.weekdayNames('en', 0)[0].long, 'Sunday');
        assert.equal(picker.weekdayNames('fr', 1)[0].long, 'lundi');
        assert.equal(picker.dayLabel('en', '2026-12-07'), 'Monday, December 7, 2026');
        assert.equal(picker.dayLabel('pt', '2026-12-07'), 'segunda-feira, 7 de dezembro de 2026');
        assert.deepEqual(picker.periodNames('en'), ['AM', 'PM']);
    });

    it('takes today from the device’s own calendar day, not UTC', () => {
        assert.equal(picker.localToday(new Date(2026, 11, 31, 23, 30)), '2026-12-31');
        assert.equal(picker.localToday(new Date(2027, 0, 1, 0, 5)), '2027-01-01');
    });

    it('a tap on the phone sheet’s backdrop closes the picker on its own click, not before it (CLD-083)', () => {
        // Closed at pointerdown, the backdrop vanished before the tap's click, which then reached
        // the field beneath: iPhone opened its own picker over the value just chosen.
        assert.equal(picker.dismissOn({ inPanel: false, onToggle: false, onBackdrop: true }), 'click');
        assert.equal(
            picker.dismissOn({ inPanel: false, onToggle: false, onBackdrop: false }),
            'pointerdown',
            'without a backdrop, a press elsewhere closes it at once and goes on to what was pressed'
        );
        assert.equal(picker.dismissOn({ inPanel: true, onToggle: false, onBackdrop: false }), '');
        assert.equal(picker.dismissOn({ inPanel: false, onToggle: true, onBackdrop: false }), '');
    });
});
