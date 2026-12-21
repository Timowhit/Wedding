import { MUSIC_SECTIONS, MUSIC_SECTION_NAME_MAX } from '../constants.js';
import { checkText, collectErrors, isUuid, readText } from './common.js';

/** Validators for the music (DJ) page. */

const TRACK_ID = /^[A-Za-z0-9]{22}$/;
// open.spotify.com/track/<id>, with an optional /intl-xx/ part and ?si= or another query after it.
const TRACK_LINK =
    /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?track\/([A-Za-z0-9]{22})(?:[/?#].*)?$/i;
const TRACK_URI = /^spotify:track:([A-Za-z0-9]{22})$/;
const LINK_MAX = 500;

/**
 * The track id in something a person pasted: a Spotify track link, a spotify:track: URI or a bare id.
 * @param {unknown} text
 * @returns {string|null}
 */
const parseTrackLink = (text) => {
    const value = typeof text === 'string' ? text.trim() : '';
    if (value.length > LINK_MAX) return null;
    if (TRACK_ID.test(value)) return value;
    return (TRACK_LINK.exec(value) ?? TRACK_URI.exec(value))?.[1] ?? null;
};

/**
 * A reference to one of the wedding's sections from a form or URL: its id, or a default's slug
 * (forms and links from before sections could change). Whether it is this wedding's is for the
 * model to say.
 * @param {unknown} text
 * @returns {string|null}
 */
const readSectionRef = (text) => {
    const value = readText(text);
    return isUuid(value) || MUSIC_SECTIONS.some((section) => section.slug === value) ? value : null;
};

/**
 * "Add a song by its Spotify link": the link and the section to add it to.
 * @param {object} [body] - req.body
 * @returns {{values: {link: string, section: string}, data: {trackId: string|null, sectionRef: string|null}, errors: Array}}
 */
const validateTrackLink = (body = {}) => {
    const values = { link: readText(body.link), section: readText(body.section) };
    const { errors, fail } = collectErrors();
    const trackId = parseTrackLink(values.link);
    if (!trackId) fail('link', 'music.badLink');
    const sectionRef = readSectionRef(values.section);
    if (!sectionRef) fail('section', 'validation.choice');
    return { values, data: { trackId, sectionRef }, errors };
};

/**
 * A music section's name, typed when adding or renaming one (REQ-086).
 * @param {object} [body] - req.body
 * @returns {{values: {name: string}, data: {name: string}, errors: Array}}
 */
const validateSectionName = (body = {}) => {
    const values = { name: readText(body.name) };
    const { errors, fail } = collectErrors();
    checkText(fail, 'name', values.name, { required: true, max: MUSIC_SECTION_NAME_MAX });
    return { values, data: { name: values.name }, errors };
};

export { parseTrackLink, readSectionRef, validateSectionName, validateTrackLink };
