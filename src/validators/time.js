import { checkText, collectErrors, isValidDate, parseMoney, readText } from './common.js';

/** A day has this many minutes; no entry can be longer. */
const MAX_MINUTES_PER_ENTRY = 24 * 60;
const MINUTES_PER_HOUR = 60;
const NOTE_MAX = 500;
const DECIMAL_HOURS = /^\d{1,2}(?:[.,]\d{1,2})?$/;
const CLOCK_HOURS = /^(\d{1,2}):([0-5]\d)$/;
const DECIMAL_COMMA = /^\d+,\d{1,2}$/;

/**
 * Hours typed as "1.5", "1,5" or "1:30", in minutes; null when it is neither.
 * @param {string} text
 * @returns {number|null}
 */
const parseDuration = (text) => {
    const clock = CLOCK_HOURS.exec(text);
    if (clock) return Number(clock[1]) * MINUTES_PER_HOUR + Number(clock[2]);
    if (DECIMAL_HOURS.test(text)) return Math.round(Number(text.replace(',', '.')) * MINUTES_PER_HOUR);
    return null;
};

/**
 * One time entry: a wedding of the person's, a real date, 1 minute to 24 hours, an optional note.
 * @param {object} [body] - req.body
 * @param {string[]} weddingIds - The weddings the person can log time on.
 * @returns {{values: object, data: {weddingId: string, workedOn: string, minutes: number, note: string|null}, errors: Array}}
 */
const validateTimeEntry = (body = {}, weddingIds = []) => {
    const values = Object.fromEntries(
        ['wedding_id', 'worked_on', 'hours', 'note'].map((field) => [field, readText(body[field])])
    );
    const { errors, fail } = collectErrors();
    if (!weddingIds.includes(values.wedding_id)) fail('wedding_id', 'time.pickWedding');
    if (!isValidDate(values.worked_on)) fail('worked_on', 'validation.date');
    const minutes = parseDuration(values.hours);
    if (minutes === null || minutes < 1 || minutes > MAX_MINUTES_PER_ENTRY) fail('hours', 'time.hoursFormat');
    checkText(fail, 'note', values.note, { max: NOTE_MAX });
    return {
        values,
        data: {
            weddingId: values.wedding_id,
            workedOn: values.worked_on,
            minutes,
            note: values.note === '' ? null : values.note
        },
        errors
    };
};

/**
 * An hourly rate: a money amount, or blank to clear it.
 * @param {object} [body] - req.body
 * @returns {{values: {rate: string}, data: {rate: number|null}, errors: Array}}
 */
const validateHourlyRate = (body = {}) => {
    const values = { rate: readText(body.rate) };
    const { errors, fail } = collectErrors();
    // "45,50" is a decimal comma (as the hours field accepts), not a thousands separator.
    const text = DECIMAL_COMMA.test(values.rate) ? values.rate.replace(',', '.') : values.rate;
    const rate = text === '' ? null : parseMoney(text);
    if (values.rate !== '' && rate === null) fail('rate', 'validation.amount');
    return { values, data: { rate }, errors };
};

export { validateTimeEntry, validateHourlyRate, parseDuration, NOTE_MAX };
