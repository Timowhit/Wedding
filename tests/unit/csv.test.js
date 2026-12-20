import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv } from '../../src/utils/csv.js';

describe('CSV for data exports (CLD-060)', () => {
    it('quotes commas, quotes and line breaks, and leaves plain text alone', () => {
        assert.equal(csvCell('Ana'), 'Ana');
        assert.equal(csvCell('Smith, Ana'), '"Smith, Ana"');
        assert.equal(csvCell('The "big" day'), '"The ""big"" day"');
        assert.equal(csvCell('line one\nline two'), '"line one\nline two"');
        assert.equal(csvCell('Zoë 💍 ação'), 'Zoë 💍 ação');
    });

    it('writes empty cells for null, ISO text for dates and JSON for objects', () => {
        assert.equal(csvCell(null), '');
        assert.equal(csvCell(undefined), '');
        assert.equal(csvCell(new Date('2027-06-05T14:30:00Z')), '2027-06-05T14:30:00.000Z');
        assert.equal(csvCell({ shoe: 42 }), '"{""shoe"":42}"');
        assert.equal(csvCell(true), 'true');
        assert.equal(csvCell(0), '0');
    });

    it('stops a spreadsheet from running typed text as a formula, but keeps negative numbers', () => {
        assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
        assert.equal(csvCell('+1 555 0100'), "'+1 555 0100");
        assert.equal(csvCell('@cmd'), "'@cmd");
        assert.equal(csvCell('-2+3'), "'-2+3");
        assert.equal(csvCell('\tsneaky'), "'\tsneaky");
        assert.equal(csvCell('-12.50'), '-12.50');
        assert.equal(csvCell(-1250), '-1250');
    });

    it('starts with a byte-order mark, writes a header row and ends rows with CRLF', () => {
        const csv = toCsv(['name', 'rsvp'], [{ name: 'Ana', rsvp: 'yes', secret: 'never' }, { name: 'Bo' }]);
        assert.equal(csv, '\uFEFFname,rsvp\r\nAna,yes\r\nBo,\r\n');
        assert.equal(toCsv(['name'], []), '\uFEFFname\r\n');
    });
});
