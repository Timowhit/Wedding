import { MAX_GUEST_IMPORT_ROWS } from '../constants.js';
import { validateGuest } from './planning.js';

/** Text pasted in one import, in characters: room for MAX_GUEST_IMPORT_ROWS long rows. */
const GUEST_IMPORT_TEXT_MAX = 200_000;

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
const DEFAULT_COLUMNS = Object.freeze(['name', 'group_name', 'plus_one', 'meal', 'diet', 'accessibility']);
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

/**
 * Splits pasted text into rows of cells, with the line each row starts on. Quotes work as in
 * CSV: a quoted cell may hold the separator, a line break or a doubled quote. Blank rows are
 * dropped.
 * @param {string} text
 * @returns {Array<{line: number, cells: string[]}>}
 */
const parseLines = (text) => {
    const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '') ?? '';
    const delimiter = detectDelimiter(firstLine);
    const rows = [];
    let cells = [];
    let cell = '';
    let quoted = false;
    let line = 1;
    let rowLine = 1;
    const endRow = () => {
        cells.push(cell.trim());
        if (cells.some((value) => value !== '')) rows.push({ line: rowLine, cells });
        cells = [];
        cell = '';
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
        } else if (char === '"' && cell.trim() === '') {
            quoted = true;
            cell = '';
        } else if (char === delimiter) {
            cells.push(cell.trim());
            cell = '';
        } else if (char === '\n' || char === '\r') {
            if (char === '\r' && text[i + 1] === '\n') i += 1;
            endRow();
            line += 1;
            rowLine = line;
        } else cell += char;
    }
    endRow();
    return rows;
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
    if (lines.length > 0 && lines[0].cells.some((cell) => fieldForHeader(cell) === 'name')) {
        columns = lines[0].cells.map(fieldForHeader);
        lines = lines.slice(1);
    }
    if (lines.length === 0) return { values, rows: [], errors: [{ field: 'text', key: 'guestImport.empty' }] };
    if (lines.length > MAX_GUEST_IMPORT_ROWS)
        return {
            values,
            rows: [],
            errors: [{ field: 'text', key: 'guestImport.tooMany', vars: { max: MAX_GUEST_IMPORT_ROWS } }]
        };

    const existing = new Set(existingNames.map((name) => name.trim().toLowerCase()));
    const seen = new Set();
    const rows = lines.map(({ line, cells }) => {
        const body = { rsvp: 'Pending' };
        columns.forEach((field, index) => {
            if (field === 'rsvp') body.rsvp = readRsvp(cells[index]);
            else if (field && cells[index] !== undefined) body[field] = cells[index];
        });
        const guest = validateGuest(body);
        const key = guest.data.name.toLowerCase();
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

export { parseTable, validateGuestImport, GUEST_IMPORT_TEXT_MAX };
