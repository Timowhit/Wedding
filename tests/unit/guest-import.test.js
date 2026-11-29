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
});
