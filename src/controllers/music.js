import { withRawVars } from '../utils/activity-wording.js';
import { MUSIC_SECTIONS_MAX, MUSIC_SECTION_NAME_MAX } from '../constants.js';
import {
    addSection,
    addTrack,
    deleteMusicSection,
    deleteSection,
    deleteTrack,
    findSection,
    findSections,
    findTracks,
    moveSection,
    moveTrack,
    renameSection
} from '../models/music.js';
import { getTrack, getTrackByLink, isSpotifyConfigured, isSpotifyTrackId, searchTracks } from '../services/spotify.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { isUuid, readText } from '../validators/common.js';
import { readSectionRef, validateSectionName, validateTrackLink } from '../validators/music.js';
import { validateSearch } from '../validators/planning.js';

/** i18n keys for each ServiceError reason. */
const SERVICE_MESSAGES = {
    busy: 'music.searchBusy',
    'not-configured': 'music.notConfigured',
    unavailable: 'music.searchFailed',
    'not-found': 'music.trackMissing'
};

const HTTP_TOO_MANY_REQUESTS = 429;
const DIRECTIONS = ['up', 'down'];

/** A section's name as people see it: a default stays translated until someone renames it. */
/** A default section's translation key, for the activity log; null for one someone named. */
const rawSectionLabel = (section) => (section.preset ? { key: `music.section.${section.preset}` } : null);

const sectionLabel = (req, section) => (section.preset ? req.t(`music.section.${section.preset}`) : section.name);

/** The wedding's sections, in order, each with the label to show. */
const labelledSections = async (req) =>
    (await findSections(req.wedding.id)).map((section) => ({ ...section, label: sectionLabel(req, section) }));

/** The songs grouped by section, in the page's section order and each section's own order. */
const groupBySection = (sections, tracks) =>
    sections.map((section) => ({
        ...section,
        tracks: tracks.filter((track) => track.section_id === section.id)
    }));

/** One of this wedding's sections from a form or URL value, with its label, or null. */
const sectionFrom = async (req, value) => {
    const ref = readSectionRef(value);
    const section = ref ? await findSection(req.wedding.id, ref) : null;
    return section ? { ...section, label: sectionLabel(req, section) } : null;
};

/** A song's Spotify link: pasted into a Spotify desktop playlist, these lines add the songs in order. */
const spotifyLink = (trackId) => `https://open.spotify.com/track/${trackId}`;

/** Logs unexpected errors; returns the i18n key for a service failure, or rethrows anything else. */
const serviceMessage = (err) => {
    if (err.name !== 'ServiceError') throw err;
    // Spotify's quota is spent (429): point to "add by link", which needs no quota.
    if (err.status === HTTP_TOO_MANY_REQUESTS) return SERVICE_MESSAGES.busy;
    if (err.reason === 'unavailable') console.error('Spotify:', err.message);
    return SERVICE_MESSAGES[err.reason];
};

/** The song search for `?q=`: its results, or the i18n key of why there are none. */
const runSearch = async (req) => {
    const { query, errors } = validateSearch(req.query.q);
    let results = [];
    let searchError = null;
    if (query && isSpotifyConfigured()) {
        try {
            results = await searchTracks(query);
        } catch (err) {
            searchError = serviceMessage(err);
        }
    }
    return { query, errors, results, searchError };
};

const renderMusic = async (req, res, { status = 200, linkForm, sectionForm, renameForm } = {}) => {
    const { query, errors, results, searchError } = await runSearch(req);

    const [sections, tracks] = await Promise.all([labelledSections(req), findTracks(req.wedding.id)]);
    const playlists = groupBySection(sections, tracks).map((playlist) => ({
        ...playlist,
        links: playlist.tracks.map((track) => spotifyLink(track.track_id)).join('\n')
    }));

    res.status(errors.length > 0 ? 400 : status).render('music', {
        title: req.t('music.title'),
        query,
        results,
        searchError,
        searchEnabled: isSpotifyConfigured(),
        sections,
        playlists,
        trackCount: tracks.length,
        errors,
        linkForm: linkForm ?? { values: { link: '', section: sections[0]?.id ?? '' }, errors: [] },
        sectionForm: sectionForm ?? { values: { name: '' }, errors: [] },
        renameForm: renameForm ?? null,
        sectionLimits: { name: MUSIC_SECTION_NAME_MAX, count: MUSIC_SECTIONS_MAX }
    });
};

/** GET /music: the playlists, a song search (when Spotify keys are set) and "add by link". */
const showMusic = (req, res) => renderMusic(req, res);

/**
 * GET /music/search?q=: only the results list, for the search that runs as the person types
 * (REQ-085). The forms in it come back to the full page, as if the search had been submitted.
 */
const showMusicSearch = async (req, res) => {
    const { query, errors, results, searchError } = await runSearch(req);
    res.locals.currentUrl = query ? `/music?${new URLSearchParams({ q: query })}` : '/music';
    res.status(errors.length > 0 ? 400 : 200).render('partials/music-results', {
        query,
        results,
        searchError: isSpotifyConfigured() ? searchError : 'music.notConfigured',
        sections: await labelledSections(req)
    });
};

/** POST /music/links: adds a song from a pasted Spotify link (works without Spotify keys). */
const processAddLink = async (req, res) => {
    const { values, data, errors } = validateTrackLink(req.body);
    const section = data.sectionRef ? await sectionFrom(req, data.sectionRef) : null;
    if (data.sectionRef && !section) errors.push({ field: 'section', key: 'validation.choice' });
    if (errors.length > 0) return renderMusic(req, res, { status: 400, linkForm: { values, errors } });
    let track;
    try {
        track = await getTrackByLink(data.trackId);
    } catch (err) {
        serviceMessage(err); // logs outages, rethrows anything that isn't a service error
        const key = err.reason === 'not-found' ? 'music.linkMissing' : 'music.linkFailed';
        return renderMusic(req, res, { status: 400, linkForm: { values, errors: [{ field: 'link', key }] } });
    }
    const added = await addTrack(req.wedding.id, { ...track, sectionId: section.id });
    setFlash(
        req,
        added ? 'success' : 'info',
        added ? 'music.trackAdded' : 'music.trackDuplicate',
        withRawVars({ name: track.trackName, section: section.label }, { section: rawSectionLabel(section) })
    );
    res.redirect('/music');
};

/** POST /music/tracks/:id/move: one place up or down in its section. */
const processMoveTrack = async (req, res, next) => {
    const direction = DIRECTIONS.includes(req.body?.direction) ? req.body.direction : null;
    if (!isUuid(req.params.id) || !direction || !(await moveTrack(req.params.id, req.wedding.id, direction)))
        return next();
    res.redirect(`/music#track-${req.params.id}`);
};

/** Adds a search result to a section. Only the Spotify id comes from the form. */
const processAddTrack = async (req, res) => {
    const section = await sectionFrom(req, req.body?.section);
    const trackId = readText(req.body?.track_id);
    const back = backTo(req, '/music');
    if (!section || !isSpotifyTrackId(trackId)) {
        setFlash(req, 'error', 'music.trackMissing');
        return res.redirect(back);
    }

    let track;
    try {
        track = await getTrack(trackId);
    } catch (err) {
        setFlash(req, 'error', serviceMessage(err));
        return res.redirect(back);
    }

    const added = await addTrack(req.wedding.id, { ...track, sectionId: section.id });
    setFlash(
        req,
        added ? 'success' : 'info',
        added ? 'music.trackAdded' : 'music.trackDuplicate',
        withRawVars({ name: track.trackName, section: section.label }, { section: rawSectionLabel(section) })
    );
    res.redirect(back);
};

const processDeleteTrack = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteTrack(req.params.id, req.wedding.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'music.trackRemoved', { name });
    res.redirect(backTo(req, '/music'));
};

const processClearSection = async (req, res, next) => {
    const section = await sectionFrom(req, req.params.section);
    if (!section) return next();
    const removed = await deleteSection(req.wedding.id, section.id);
    setFlash(
        req,
        'success',
        'music.sectionCleared',
        withRawVars({ count: removed, section: section.label }, { section: rawSectionLabel(section) })
    );
    res.redirect(backTo(req, '/music'));
};

/** POST /music/sections: a new section at the end (REQ-086). */
const processAddSection = async (req, res) => {
    const { values, data, errors } = validateSectionName(req.body);
    if (errors.length === 0) {
        const outcome = await addSection(req.wedding.id, data.name);
        if (outcome === 'full')
            errors.push({ field: 'name', key: 'music.sectionsFull', vars: { max: MUSIC_SECTIONS_MAX } });
        if (outcome === 'taken') errors.push({ field: 'name', key: 'music.sectionTaken' });
    }
    if (errors.length > 0) return renderMusic(req, res, { status: 400, sectionForm: { values, errors } });
    setFlash(req, 'success', 'music.sectionAdded', { section: data.name });
    res.redirect('/music#music-sections');
};

/** POST /music/sections/:section/rename: shows the typed name from then on, even for a default. */
const processRenameSection = async (req, res, next) => {
    const section = await sectionFrom(req, req.params.section);
    if (!section) return next();
    const { values, data, errors } = validateSectionName(req.body);
    // Saving a default under the name it already shows keeps it translated for everyone else.
    if (errors.length === 0 && data.name === section.label) return res.redirect('/music#music-sections');
    if (errors.length === 0 && (await renameSection(req.wedding.id, section.id, data.name)) === 'taken')
        errors.push({ field: 'name', key: 'music.sectionTaken' });
    if (errors.length > 0)
        return renderMusic(req, res, { status: 400, renameForm: { id: section.id, values, errors } });
    setFlash(
        req,
        'success',
        'music.sectionRenamed',
        withRawVars({ from: section.label, section: data.name }, { from: rawSectionLabel(section) })
    );
    res.redirect('/music#music-sections');
};

/** POST /music/sections/:section/move: one place up or down. */
const processMoveSection = async (req, res, next) => {
    const direction = DIRECTIONS.includes(req.body?.direction) ? req.body.direction : null;
    const section = direction ? await sectionFrom(req, req.params.section) : null;
    if (!section || !(await moveSection(req.wedding.id, section.id, direction))) return next();
    res.redirect(`/music#section-${section.id}`);
};

/** POST /music/sections/:section/delete: the section and its songs; the last one always stays. */
const processDeleteSection = async (req, res, next) => {
    const section = await sectionFrom(req, req.params.section);
    if (!section) return next();
    const { result, songs } = await deleteMusicSection(req.wedding.id, section.id);
    if (result === 'missing') return next();
    if (result === 'last') setFlash(req, 'error', 'music.sectionLast');
    else
        setFlash(
            req,
            'success',
            'music.sectionDeleted',
            withRawVars({ section: section.label, count: songs }, { section: rawSectionLabel(section) })
        );
    res.redirect('/music#music-sections');
};

/**
 * GET /music/export.txt?section=: the songs' Spotify links, one per line in the app's order, as
 * plain text to copy into a Spotify playlist (REQ-088). Without `section`, every section in turn.
 */
const showMusicExport = async (req, res, next) => {
    const asked = readText(req.query.section);
    const section = asked ? await sectionFrom(req, asked) : null;
    if (asked && !section) return next();
    const [sections, tracks] = await Promise.all([findSections(req.wedding.id), findTracks(req.wedding.id)]);
    const lines = groupBySection(sections, tracks)
        .filter((playlist) => !section || playlist.id === section.id)
        .flatMap((playlist) => playlist.tracks.map((track) => spotifyLink(track.track_id)));
    res.type('text/plain; charset=utf-8')
        .set('Content-Disposition', 'inline')
        .send(lines.length > 0 ? `${lines.join('\n')}\n` : '');
};

export {
    showMusic,
    showMusicExport,
    showMusicSearch,
    processAddTrack,
    processAddLink,
    processMoveTrack,
    processDeleteTrack,
    processClearSection,
    processAddSection,
    processRenameSection,
    processMoveSection,
    processDeleteSection
};
