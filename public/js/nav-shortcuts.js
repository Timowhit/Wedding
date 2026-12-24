/**
 * Menu shortcuts (Settings > Menu): the two keys a person chose for a page, such as "g" then "b",
 * pressed one after the other within a moment.
 * Pure helpers, kept apart from app.js so tests can run them without a browser; app.js decides
 * when a key press counts (never while typing in a field) and follows the link.
 */
(function (root) {
    'use strict';

    const WINDOW_MS = 1500;
    // Pressing one of these on its own (Shift for a capital, say) neither starts nor cancels a
    // shortcut, so "G" then "L" typed with Shift works like "g" then "l".
    const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock']);
    // Digits come from the key's place, not its character: on a French keyboard the 1 key types
    // "&" unless Shift is held, and the number pad types digits only with Num Lock on.
    const DIGIT_CODE = /^(?:Digit|Numpad)([0-9])$/;
    // Letters come from the character typed (so AZERTY and Dvorak keep their own letters), but on
    // a layout without Latin letters (Greek, Cyrillic, Hebrew…) from the key's place instead.
    const LETTER_CODE = /^Key([A-Z])$/;
    const LATIN = /^[a-z0-9]$/;

    /**
     * The shortcut key a key press stands for: a lower-case letter, a digit, or another key name.
     * A letter key that types a non-Latin character ("б" on a Russian keyboard) counts as its
     * place's Latin letter ("KeyD" gives "d").
     * @param {{key: string, code?: string}} event - A keydown event.
     * @returns {string}
     */
    const keyOf = (event) => {
        const code = event.code || '';
        const digit = DIGIT_CODE.exec(code);
        if (digit) return digit[1];
        const key = String(event.key || '').toLowerCase();
        const letter = LETTER_CODE.exec(code);
        return letter && key.length === 1 && !LATIN.test(key) ? letter[1].toLowerCase() : key;
    };

    /**
     * Follows key presses and says when one completes a shortcut.
     * @param {Object<string, string>} shortcuts - Address of each page, by its two keys ("gb").
     * @returns {(event: {key: string, code?: string, repeat?: boolean, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean}, now: number) => string|null}
     *   Called with each keydown that may count; returns the page's address when the press
     *   completes a shortcut, otherwise null.
     */
    const createReader = (shortcuts) => {
        const has = (pair) => Object.prototype.hasOwnProperty.call(shortcuts, pair);
        const firstKeys = new Set(Object.keys(shortcuts).map((pair) => pair.charAt(0)));
        let first = null;
        let firstAt = 0;
        return (event, now) => {
            // Ctrl, Alt and Cmd belong to the browser and screen readers; a held key is one press.
            if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return null;
            if (MODIFIERS.has(event.key)) return null;
            const key = keyOf(event);
            const pair = first !== null && now - firstAt < WINDOW_MS ? first + key : null;
            first = null;
            if (pair !== null && has(pair)) return shortcuts[pair];
            // Any key that starts a shortcut waits for its second key, even right after another
            // first key ("a", "g", "b" opens the "gb" page).
            if (key.length === 1 && firstKeys.has(key)) {
                first = key;
                firstAt = now;
            }
            return null;
        };
    };

    /**
     * Keeps track of forms with changes not yet sent, so a shortcut asks before leaving them
     * (CLD-038). A form counts from its first change until it is sent or reset. Forms that save
     * themselves ([data-autosave]) are left out: they save, or warn, as the page unloads.
     * @param {(message: string) => boolean} ask - window.confirm, or a stand-in in tests.
     * @param {string} message - The question, already translated.
     * @returns {{changed: (form: object) => void, done: (form: object) => void, mayLeave: () => boolean}}
     */
    const createLeaveGuard = (ask, message) => {
        const changed = new Set();
        return {
            changed: (form) => changed.add(form),
            done: (form) => changed.delete(form),
            mayLeave: () => changed.size === 0 || ask(message) === true
        };
    };

    /**
     * Whether a shortcut's page can open. Online it always can; offline only if the page is saved
     * on this device, otherwise the browser would land on the offline page instead (CLD-038).
     * A lookup that fails lets the page open, as before.
     * @param {() => boolean} isOnline
     * @param {(url: string) => Promise<unknown>|null} findSaved - The saved copy of a URL, if any (caches.match).
     * @returns {(url: string) => Promise<boolean>}
     */
    const createOfflineCheck = (isOnline, findSaved) => (url) => {
        if (isOnline() || !findSaved) return Promise.resolve(true);
        return Promise.resolve()
            .then(() => findSaved(url))
            .then(
                (saved) => Boolean(saved),
                () => true
            );
    };

    root.FPNavShortcuts = { WINDOW_MS, keyOf, createReader, createLeaveGuard, createOfflineCheck };
})(typeof window === 'undefined' ? globalThis : window);
