import { ACTIVITY_WORDING } from '../constants.js';

/** The `{name}` placeholders a translation uses. */
const placeholdersOf = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]);

/**
 * The message key the activity log shows for an entry: its log wording (ACTIVITY_WORDING) when
 * the entry has a value for every placeholder that wording uses, otherwise its own key, so an
 * entry logged before its name was stored still reads as it did.
 * @param {string} key - The logged success message key.
 * @param {object|null|undefined} vars - The values logged with it.
 * @param {Record<string, string>} dictionary - The default language's translations.
 * @returns {string}
 */
const activityWording = (key, vars, dictionary) => {
    const wording = ACTIVITY_WORDING[key];
    if (!wording || !(wording in dictionary)) return key;
    const values = vars ?? {};
    const complete = placeholdersOf(dictionary[wording]).every(
        (name) => values[name] !== undefined && values[name] !== null && values[name] !== ''
    );
    return complete ? wording : key;
};

/** Where a message's values keep the translation keys behind words translated for its author. */
const RAW_VARS = '_raw';

/**
 * Flash values plus the translation key behind each value that was translated for the author
 * (a default budget category, room or music section), so the activity log can show it in each
 * reader's language (CLD-011). Values given as null were typed by someone and stay as they are.
 * @param {object} vars - The message's values, as the author sees them.
 * @param {Record<string, {key: string, vars?: object}|null>} raw - Per value name, its translation key.
 * @returns {object}
 */
const withRawVars = (vars, raw) => {
    const kept = Object.fromEntries(Object.entries(raw).filter(([, value]) => value));
    return Object.keys(kept).length > 0 ? { ...vars, [RAW_VARS]: kept } : vars;
};

/**
 * A logged entry's values for a reader: each value stored with its translation key is translated
 * again with `t`, in the reader's language; the rest are returned as they were logged.
 * @param {object|null|undefined} vars - The values logged with an entry.
 * @param {(key: string, vars?: object) => string} t - The reader's translate function.
 * @returns {object}
 */
const readerVars = (vars, t) => {
    const { [RAW_VARS]: raw, ...values } = vars ?? {};
    if (!raw || typeof raw !== 'object') return values;
    for (const [name, entry] of Object.entries(raw)) {
        if (typeof entry?.key === 'string') values[name] = t(entry.key, entry.vars ?? {});
    }
    return values;
};

export { activityWording, withRawVars, readerVars, RAW_VARS };
