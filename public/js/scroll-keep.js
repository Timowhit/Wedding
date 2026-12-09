/**
 * Keeps the page where it was after a form is sent (see "Keep the scroll position" in app.js).
 * Forms post, the server redirects back (post/redirect/get) and the browser would open the page
 * at the top; app.js notes the scroll position when a form is sent and puts it back when the
 * same page loads again soon after. Pure helpers, kept apart so tests can run them without a
 * browser. Only a path and a number are stored (sessionStorage), never what the form held.
 */
(function (root) {
    'use strict';

    const STORAGE_KEY = 'fp-scroll';
    // Long enough for a slow save on a weak signal; short enough that a page opened later from
    // a link or the history never jumps to an old position.
    const MAX_AGE_MS = 30 * 1000;

    // Element ids are short; anything else is not one of ours.
    const ID_PATTERN = /^[A-Za-z][\w-]{0,99}$/;

    /**
     * What to store when a form is sent from a page, or before the page redraws itself.
     * @param {string} path - location.pathname of the page the form is on.
     * @param {number} y - window.scrollY.
     * @param {number} now - Date.now().
     * @param {{focus?: string, redrawn?: boolean}} [extra] - For a redraw (Settings > Menu): the id
     *   of the field that had focus, to give it back, and that the page redrew after a save.
     * @returns {string}
     */
    const noteFor = (path, y, now, extra = {}) => {
        const note = { path, y: Math.max(0, Math.round(y)), at: now };
        if (typeof extra.focus === 'string' && ID_PATTERN.test(extra.focus)) note.focus = extra.focus;
        if (extra.redrawn === true) note.redrawn = true;
        return JSON.stringify(note);
    };

    const readNote = (text, page) => {
        if (!text) return null;
        let note;
        try {
            note = JSON.parse(text);
        } catch {
            return null;
        }
        if (!note || typeof note !== 'object' || note.path !== page.path) return null;
        const age = page.now - note.at;
        if (!Number.isFinite(age) || age < 0 || age > MAX_AGE_MS) return null;
        return note;
    };

    /**
     * Where to scroll on page load, or null to leave the page at the top (or at its #anchor).
     * Only the page the form was sent from is restored, and only when it has no form errors:
     * a form that failed must show its error summary, which sits at the top.
     * @param {string|null} text - What sessionStorage holds.
     * @param {{ path: string, now: number, hasHash: boolean, hasErrors: boolean }} page
     * @returns {number|null}
     */
    const restoreTo = (text, page) => {
        if (page.hasHash || page.hasErrors) return null;
        const note = readNote(text, page);
        if (!note || !Number.isFinite(note.y) || note.y <= 0) return null;
        return note.y;
    };

    /**
     * After the page redrew itself to show a saved change (Settings > Menu): which field to give
     * focus back to, or null when this load is not such a redraw. Same page and age rules as
     * restoreTo, so a page opened later never takes focus.
     * @param {string|null} text - What sessionStorage holds.
     * @param {{ path: string, now: number }} page
     * @returns {{focus: string|null}|null}
     */
    const redrawnFrom = (text, page) => {
        const note = readNote(text, page);
        if (!note || note.redrawn !== true) return null;
        return { focus: typeof note.focus === 'string' && ID_PATTERN.test(note.focus) ? note.focus : null };
    };

    root.FPScrollKeep = { STORAGE_KEY, MAX_AGE_MS, noteFor, restoreTo, redrawnFrom };
})(typeof window === 'undefined' ? globalThis : window);
