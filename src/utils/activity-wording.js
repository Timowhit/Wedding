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

export { activityWording };
