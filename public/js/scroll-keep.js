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

    /**
     * What to store when a form is sent from a page.
     * @param {string} path - location.pathname of the page the form is on.
     * @param {number} y - window.scrollY.
     * @param {number} now - Date.now().
     * @returns {string}
     */
    const noteFor = (path, y, now) => JSON.stringify({ path, y: Math.max(0, Math.round(y)), at: now });

    /**
     * Where to scroll on page load, or null to leave the page at the top (or at its #anchor).
     * Only the page the form was sent from is restored, and only when it has no form errors:
     * a form that failed must show its error summary, which sits at the top.
     * @param {string|null} text - What sessionStorage holds.
     * @param {{ path: string, now: number, hasHash: boolean, hasErrors: boolean }} page
     * @returns {number|null}
     */
    const restoreTo = (text, page) => {
        if (!text || page.hasHash || page.hasErrors) return null;
        let note;
        try {
            note = JSON.parse(text);
        } catch {
            return null;
        }
        if (!note || typeof note !== 'object' || note.path !== page.path) return null;
        if (!Number.isFinite(note.y) || note.y <= 0) return null;
        const age = page.now - note.at;
        if (!Number.isFinite(age) || age < 0 || age > MAX_AGE_MS) return null;
        return note.y;
    };

    root.FPScrollKeep = { STORAGE_KEY, MAX_AGE_MS, noteFor, restoreTo };
})(typeof window === 'undefined' ? globalThis : window);
