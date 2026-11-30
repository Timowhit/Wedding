import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_GUEST_IMPORT_ROWS } from '../../src/constants.js';
import { parseTable, validateGuestImport } from '../../src/validators/guest-import.js';

describe('guest import: reading a pasted spreadsheet', () => {
    it('reads commas, quotes with commas and doubled quotes inside, and blank lines', () => {
        assert.deepEqual(parseTable('Name,Group\n"Lopez, Maria","The ""Lopez"" side"\n\nTom,\n'), [
            ['Name', 'Group'],
            ['Lopez, Maria', 'The "Lopez" side'],
            ['Tom', '']
        ]);
    });

    it('reads tabs (copied from a spreadsheet) and semicolons (European CSV)', () => {
        assert.deepEqual(parseTable('Maria\tFamily\r\nTom\tWork'), [
            ['Maria', 'Family'],
            ['Tom', 'Work']
        ]);
        assert.deepEqual(parseTable('Maria;Family;1,5'), [['Maria', 'Family', '1,5']]);
    });

    it('recognises a header row in any of the four languages, in any column order', () => {
        const { rows } = validateGuestImport('Grupo,Nombre,Menú\nFamilia,María,Pescado', []);
        assert.equal(rows.length, 1);
        assert.deepEqual(
            { name: rows[0].data.name, group: rows[0].data.groupName, meal: rows[0].data.meal },
            { name: 'María', group: 'Familia', meal: 'Pescado' }
        );
        const french = validateGuestImport('Nom;Régime\nLéa;Sans gluten', []).rows[0].data;
        assert.equal(french.diet, 'Sans gluten');
    });

    it('without a header the columns are name, group, plus-one, meal, diet, needs', () => {
        const [row] = validateGuestImport('Maria Lopez\tFamily\tJon\tFish\tNo nuts\tStep-free', []).rows;
        assert.deepEqual(row.data, {
            name: 'Maria Lopez',
            rsvp: 'Pending',
            groupName: 'Family',
            plusOne: 'Jon',
            meal: 'Fish',
            diet: 'No nuts',
            accessibility: 'Step-free'
        });
    });

    it('flags names already on the list or repeated in the paste, and rows without a name', () => {
        const { rows } = validateGuestImport('Name,Meal\nMaria,Fish\nmaria ,Veg\nTom,\n,Fish\nAna,Beef', ['TOM']);
        assert.deepEqual(
            rows.map((r) => [r.line, r.status]),
            [
                [2, 'new'],
                [3, 'duplicate'],
                [4, 'duplicate'],
                [5, 'invalid'],
                [6, 'new']
            ]
        );
    });

    it('reads an RSVP column in any language; anything else is Pending', () => {
        const { rows } = validateGuestImport('Name,RSVP\nA,yes\nB,Confirmado\nC,non\nD,maybe', []);
        assert.deepEqual(
            rows.map((r) => r.data.rsvp),
            ['Confirmed', 'Confirmed', 'Declined', 'Pending']
        );
    });

    it('refuses an empty paste and more than the row limit', () => {
        assert.equal(validateGuestImport('   \n', []).errors[0].key, 'guestImport.empty');
        const many = Array.from({ length: MAX_GUEST_IMPORT_ROWS + 1 }, (_, i) => `Guest ${i}`).join('\n');
        assert.equal(validateGuestImport(many, []).errors[0].key, 'guestImport.tooMany');
    });

    it('a first row of guests is not mistaken for a header, even with "Guest" or "Invité" in it', () => {
        const english = validateGuestImport('Maria Lopez\tFamily\tGuest\nTom Reed\tWork\tJane', []).rows;
        assert.deepEqual(
            english.map((r) => [r.data.name, r.data.plusOne]),
            [
                ['Maria Lopez', 'Guest'],
                ['Tom Reed', 'Jane']
            ]
        );
        const french = validateGuestImport('Léa;Famille;Invité\nJean;Travail;', []).rows;
        assert.deepEqual(
            french.map((r) => r.data.name),
            ['Léa', 'Jean']
        );
    });

    it('without a header the RSVP column is read too', () => {
        const [row] = validateGuestImport('Maria\tFam\t\t\t\t\tyes', []).rows;
        assert.equal(row.data.rsvp, 'Confirmed');
    });

    it('one column copied from a spreadsheet keeps "Last, First" names whole', () => {
        const { rows } = validateGuestImport('Lopez, Maria\nReed, Tom', []);
        assert.deepEqual(
            rows.map((r) => r.data.name),
            ['Lopez, Maria', 'Reed, Tom']
        );
    });

    it('an unmatched quote is read as an ordinary character, not swallowing the rest', () => {
        const { rows } = validateGuestImport('"Mimi Lopez\tFam\nTom\tWork', []);
        assert.deepEqual(
            rows.map((r) => r.data.name),
            ['"Mimi Lopez', 'Tom']
        );
    });

    it('line breaks and runs of spaces inside a cell become single spaces', () => {
        const [row] = validateGuestImport('Name,Group\n"Maria\r\n  Lopez",Fam', []).rows;
        assert.equal(row.data.name, 'Maria Lopez');
    });

    it('the same name with a different accent encoding or spacing is a duplicate', () => {
        const decomposed = 'Jose\u0301 Ruiz';
        const { rows } = validateGuestImport(`${decomposed}\nAna  Lopez`, ['José Ruiz', 'ana lopez']);
        assert.deepEqual(
            rows.map((r) => r.status),
            ['duplicate', 'duplicate']
        );
    });

    it('CRLF line numbers and a byte-order mark before a Portuguese semicolon header', () => {
        const { rows } = validateGuestImport('\uFEFFNome;Grupo\r\nAna;Família\r\n\r\nBia;Amigos', []);
        assert.deepEqual(
            rows.map((r) => [r.line, r.data.name, r.data.groupName]),
            [
                [2, 'Ana', 'Família'],
                [4, 'Bia', 'Amigos']
            ]
        );
    });

    it('stays fast on a large paste full of spaces and quotes', () => {
        const text = `${' '.repeat(10)}"a"`.repeat(7000).slice(0, 90_000);
        const started = Date.now();
        validateGuestImport(text, []);
        assert.ok(Date.now() - started < 300, `took ${Date.now() - started} ms`);
    });
});
