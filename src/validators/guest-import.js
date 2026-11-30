import { MAX_GUEST_IMPORT_ROWS } from '../constants.js';
import { validateGuest } from './planning.js';

/**
 * Text pasted in one import, in characters: room for MAX_GUEST_IMPORT_ROWS rows of 200 characters.
 * Sent as a form, an accented character takes up to 9 bytes, so this path gets a body limit of
 * GUEST_IMPORT_TEXT_MAX * 9 (see src/app.js).
 */
const GUEST_IMPORT_TEXT_MAX = 100_000;
/** A separator that never occurs, for reading the paste as one column. */
const ONE_COLUMN = '\u0000';
/** Columns read per row; more are ignored (no real guest list has this many). */
const MAX_COLUMNS = 50;

/** Lower case, accents and punctuation removed, so "Menú", "menu" and "MENU:" all match. */
const normalise = (text) =>
    text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();

// Header words in the four languages (normalised). A first row naming a "name" column is a header.
const HEADER_WORDS = Object.freeze({
    name: ['name', 'full name', 'guest', 'guest name', 'nombre', 'invitado', 'nom', 'invite', 'nome', 'convidado'],
    group_name: ['group', 'household', 'family', 'grupo', 'familia', 'groupe', 'famille'],
    plus_one: ['plus one', 'plusone', 'companion', 'acompanante', 'accompagnant', 'acompanhante'],
    meal: ['meal', 'menu', 'food', 'comida', 'plato', 'repas', 'plat', 'refeicao', 'prato'],
    diet: ['diet', 'dietary requirements', 'dieta', 'regime', 'regime alimentaire'],
    accessibility: [
        'accessibility',
        'needs',
        'accesibilidad',
        'necesidades',
        'accessibilite',
        'besoins',
        'acessibilidade',
        'necessidades'
    ],
    rsvp: ['rsvp', 'status', 'attending', 'estado', 'statut', 'confirmation', 'confirmacion', 'confirmacao']
});
/** Without a header row, columns are read in this order. */
const DEFAULT_COLUMNS = Object.freeze(['name', 'group_name', 'plus_one', 'meal', 'diet', 'accessibility', 'rsvp']);
const RSVP_WORDS = Object.freeze({
    Confirmed: ['confirmed', 'yes', 'y', 'si', 'confirmado', 'oui', 'confirme', 'sim'],
    Declined: ['declined', 'no', 'n', 'rechazado', 'non', 'decline', 'refuse', 'nao', 'recusado']
});

/** The separator of the first line: tab (copied from a spreadsheet), semicolon or comma. */
const detectDelimiter = (firstLine) => {
    if (firstLine.includes('\t')) return '\t';
    const count = (char) => firstLine.split(char).length - 1;
    return count(';') > count(',') ? ';' : ',';
};

/** Line breaks and runs of spaces inside a cell become one space. */
const tidyCell = (cell) => cell.replace(/\s+/g, ' ').trim();

/**
 * One pass over the text. With `quotes`, a quoted cell may hold the separator, a line break or a
 * doubled quote (as in CSV); without, quotes are ordinary characters.
 * @returns {{rows: Array<{line: number, cells: string[]}>, open: boolean}} open: a quote never closed.
 */
const scan = (text, delimiter, quotes) => {
    const rows = [];
    let cells = [];
    let cell = '';
    let blank = true; // only spaces so far in this cell (cheaper than trimming a long cell again and again)
    let quoted = false;
    let line = 1;
    let rowLine = 1;
    const endCell = () => {
        if (cells.length < MAX_COLUMNS) cells.push(tidyCell(cell));
        cell = '';
        blank = true;
    };
    const endRow = () => {
        endCell();
        if (cells.some((value) => value !== '')) rows.push({ line: rowLine, cells });
        cells = [];
    };
    for (let i = 0; i < text.length; i += 1) {
        const char = text[i];
        if (quoted) {
            if (char === '"' && text[i + 1] === '"') {
                cell += '"';
                i += 1;
            } else if (char === '"') quoted = false;
            else {
                if (char === '\n') line += 1;
                cell += char;
            }
        } else if (quotes && char === '"' && blank) {
            quoted = true;
            cell = '';
            blank = false;
        } else if (char === delimiter) endCell();
        else if (char === '\n' || char === '\r') {
            if (char === '\r' && text[i + 1] === '\n') i += 1;
            endRow();
            line += 1;
            rowLine = line;
        } else {
            cell += char;
            if (blank && char !== ' ') blank = false;
        }
    }
    endRow();
    return { rows, open: quoted };
};

/**
 * Splits pasted text into rows of cells, with the line each row starts on. Blank rows are dropped.
 * A quote left open is read again as an ordinary character, so it can't swallow the rest.
 * @param {string} text
 * @param {string} [delimiter] - Detected from the first line when not given.
 * @returns {Array<{line: number, cells: string[]}>}
 */
const parseLines = (text, delimiter) => {
    const clean = text.replace(/^\uFEFF/, '');
    const firstLine = clean.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
    const separator = delimiter ?? detectDelimiter(firstLine);
    const quoted = scan(clean, separator, true);
    return quoted.open ? scan(clean, separator, false).rows : quoted.rows;
};

/**
 * Pasted text as rows of cells (blank rows dropped).
 * @param {string} text
 * @returns {string[][]}
 */
const parseTable = (text) => parseLines(text).map((row) => row.cells);

const fieldForHeader = (cell) => {
    const word = normalise(cell);
    return Object.keys(HEADER_WORDS).find((field) => HEADER_WORDS[field].includes(word)) ?? null;
};

/**
 * The form two names are compared in: composed accents (NFC), one space between words, lower case.
 * src/models/guests.js compares the same way in SQL.
 * @param {string} name
 * @returns {string}
 */
const nameKey = (name) => name.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

const readRsvp = (cell) => {
    const word = normalise(cell ?? '');
    return Object.keys(RSVP_WORDS).find((status) => RSVP_WORDS[status].includes(word)) ?? 'Pending';
};

/**
 * Checks a pasted guest list. Each row becomes a guest (validated like the guest form) and is
 * 'new', a 'duplicate' (reason 'existing': its name is already on the list; 'repeated': earlier in
 * the paste; names compare without case or surrounding spaces) or 'invalid' (with its errors).
 * @param {string} text - The pasted text.
 * @param {string[]} existingNames - Names already on the wedding's guest list.
 * @returns {{values: {text: string}, rows: Array<{line: number, status: 'new'|'duplicate'|'invalid', reason: 'existing'|'repeated'|null, data: object, errors: Array}>, errors: Array}}
 */
const validateGuestImport = (text, existingNames) => {
    const values = { text: typeof text === 'string' ? text : '' };
    const errors = [];
    if (values.text.length > GUEST_IMPORT_TEXT_MAX)
        return { values, rows: [], errors: [{ field: 'text', key: 'guestImport.tooLong' }] };
    let lines = parseLines(values.text);
    let columns = DEFAULT_COLUMNS;
    // A header names a "name" column and nothing but known columns, so a first row of guests
    // ("Maria Lopez, Family, Guest") is never taken for one.
    const header = lines[0]?.cells.filter((cell) => cell !== '').map(fieldForHeader) ?? [];
    if (header.includes('name') && header.every(Boolean)) {
        columns = lines[0].cells.map(fieldForHeader);
        lines = lines.slice(1);
    } else if (lines.length > 0 && !/[\t;]/.test(values.text)) {
        // No header and no tabs or semicolons: one name per line, so "Lopez, Maria" stays whole.
        lines = parseLines(values.text, ONE_COLUMN);
    }
    if (lines.length === 0) return { values, rows: [], errors: [{ field: 'text', key: 'guestImport.empty' }] };
    if (lines.length > MAX_GUEST_IMPORT_ROWS)
        return {
            values,
            rows: [],
            errors: [{ field: 'text', key: 'guestImport.tooMany', vars: { max: MAX_GUEST_IMPORT_ROWS } }]
        };

    const existing = new Set(existingNames.map(nameKey));
    const seen = new Set();
    const rows = lines.map(({ line, cells }) => {
        const body = { rsvp: 'Pending' };
        columns.forEach((field, index) => {
            if (field === 'rsvp') body.rsvp = readRsvp(cells[index]);
            else if (field && cells[index] !== undefined) body[field] = cells[index];
        });
        if (body.name !== undefined) body.name = body.name.normalize('NFC');
        const guest = validateGuest(body);
        const key = nameKey(guest.data.name);
        let status = 'new';
        let reason = null;
        if (guest.errors.length > 0) status = 'invalid';
        else if (existing.has(key)) [status, reason] = ['duplicate', 'existing'];
        else if (seen.has(key)) [status, reason] = ['duplicate', 'repeated'];
        if (status === 'new') seen.add(key);
        return { line, status, reason, data: guest.data, errors: guest.errors };
    });
    return { values, rows, errors };
};

export { parseTable, validateGuestImport, nameKey, GUEST_IMPORT_TEXT_MAX };
