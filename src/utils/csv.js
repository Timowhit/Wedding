/**
 * CSV text for data exports (RFC 4180): comma-separated, CRLF line ends, fields quoted when they
 * hold a comma, quote or line break, with a byte-order mark so spreadsheet apps read UTF-8.
 */

const BOM = '\uFEFF';

/**
 * Cells a spreadsheet would run as a formula (CSV injection): text a guest or vendor typed could
 * otherwise start with "=". Plain numbers such as "-12.50" stay as they are.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/**
 * One cell as CSV text.
 * @param {unknown} value - null and undefined become empty; Dates become ISO 8601 (UTC).
 * @returns {string}
 */
const csvCell = (value) => {
    if (value === null || value === undefined) return '';
    let text;
    if (value instanceof Date) text = value.toISOString();
    else if (typeof value === 'object') text = JSON.stringify(value);
    else text = String(value);
    if (FORMULA_START.test(text) && !PLAIN_NUMBER.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * A whole CSV file: a header row of column names, then one row per record.
 * @param {string[]} columns - The keys to write, in order.
 * @param {Array<Record<string, unknown>>} rows
 * @param {string[]} [headings] - What the header row says, when not the keys themselves.
 * @returns {string}
 */
const toCsv = (columns, rows, headings = columns) =>
    BOM +
    [headings, ...rows.map((row) => columns.map((column) => row[column]))]
        .map((cells) => cells.map(csvCell).join(','))
        .join('\r\n') +
    '\r\n';

export { csvCell, toCsv };
