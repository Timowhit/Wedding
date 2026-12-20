import { MUSIC_SECTIONS } from '../constants.js';

const HTTP_TOO_MANY_REQUESTS = 429;
import { addTrack, deleteSection, deleteTrack, findTracks, moveTrack } from '../models/music.js';
import { getTrack, getTrackByLink, isSpotifyConfigured, isSpotifyTrackId, searchTracks } from '../services/spotify.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { isUuid, readText } from '../validators/common.js';
import { validateTrackLink } from '../validators/music.js';
import { validateSearch } from '../validators/planning.js';

/** i18n keys for each ServiceError reason. */
const SERVICE_MESSAGES = {
    busy: 'music.searchBusy',
    'not-configured': 'music.notConfigured',
    unavailable: 'music.searchFailed',
    'not-found': 'music.trackMissing'
};

/** @returns {{name: string, slug: string}|undefined} */
const findSection = (slug) => MUSIC_SECTIONS.find((section) => section.slug === slug);

/** The songs grouped by section, in the page's section order and each section's own order. */
const groupBySection = (tracks) =>
    MUSIC_SECTIONS.map((section) => ({
        ...section,
        tracks: tracks.filter((track) => track.section === section.name)
    }));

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

const renderMusic = async (req, res, { status = 200, linkForm } = {}) => {
    const { query, errors, results, searchError } = await runSearch(req);

    const tracks = await findTracks(req.wedding.id);
    const playlists = groupBySection(tracks).map((playlist) => ({
        ...playlist,
        links: playlist.tracks.map((track) => spotifyLink(track.track_id)).join('\n')
    }));

    res.status(errors.length > 0 ? 400 : status).render('music', {
        title: req.t('music.title'),
        query,
        results,
        searchError,
        searchEnabled: isSpotifyConfigured(),
        sections: MUSIC_SECTIONS,
        playlists,
        trackCount: tracks.length,
        errors,
        linkForm: linkForm ?? { values: { link: '', section: MUSIC_SECTIONS[0].slug }, errors: [] }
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
        sections: MUSIC_SECTIONS
    });
};

/** POST /music/links: adds a song from a pasted Spotify link (works without Spotify keys). */
const processAddLink = async (req, res) => {
    const { values, data, errors } = validateTrackLink(req.body);
    if (errors.length > 0) return renderMusic(req, res, { status: 400, linkForm: { values, errors } });
    let track;
    try {
        track = await getTrackByLink(data.trackId);
    } catch (err) {
        serviceMessage(err); // logs outages, rethrows anything that isn't a service error
        const key = err.reason === 'not-found' ? 'music.linkMissing' : 'music.linkFailed';
        return renderMusic(req, res, { status: 400, linkForm: { values, errors: [{ field: 'link', key }] } });
    }
    const added = await addTrack(req.wedding.id, { ...track, section: data.section.name });
    setFlash(req, added ? 'success' : 'info', added ? 'music.trackAdded' : 'music.trackDuplicate', {
        name: track.trackName,
        section: req.t(`music.section.${data.section.slug}`)
    });
    res.redirect('/music');
};

/** POST /music/tracks/:id/move: one place up or down in its section. */
const processMoveTrack = async (req, res, next) => {
    const direction = ['up', 'down'].includes(req.body?.direction) ? req.body.direction : null;
    if (!isUuid(req.params.id) || !direction || !(await moveTrack(req.params.id, req.wedding.id, direction)))
        return next();
    res.redirect(`/music#track-${req.params.id}`);
};

/** Adds a search result to a section. Only the Spotify id comes from the form. */
const processAddTrack = async (req, res) => {
    const section = findSection(readText(req.body?.section));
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

    const added = await addTrack(req.wedding.id, { ...track, section: section.name });
    const sectionLabel = req.t(`music.section.${section.slug}`);
    setFlash(req, added ? 'success' : 'info', added ? 'music.trackAdded' : 'music.trackDuplicate', {
        name: track.trackName,
        section: sectionLabel
    });
    res.redirect(back);
};

const processDeleteTrack = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteTrack(req.params.id, req.wedding.id))) return next();
    setFlash(req, 'success', 'music.trackRemoved');
    res.redirect(backTo(req, '/music'));
};

const processClearSection = async (req, res, next) => {
    const section = findSection(req.params.slug);
    if (!section) return next();
    const removed = await deleteSection(req.wedding.id, section.name);
    setFlash(req, 'success', 'music.sectionCleared', {
        count: removed,
        section: req.t(`music.section.${section.slug}`)
    });
    res.redirect(backTo(req, '/music'));
};

/**
 * GET /music/export.txt?section=: the songs' Spotify links, one per line in the app's order, as
 * plain text to copy into a Spotify playlist (REQ-088). Without `section`, every section in turn.
 */
const showMusicExport = async (req, res, next) => {
    const slug = readText(req.query.section);
    const section = slug ? findSection(slug) : null;
    if (slug && !section) return next();
    const playlists = groupBySection(await findTracks(req.wedding.id));
    const lines = playlists
        .filter((playlist) => !section || playlist.slug === section.slug)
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
    processClearSection
};
