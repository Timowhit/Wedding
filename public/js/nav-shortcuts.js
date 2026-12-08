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

    /**
     * The shortcut key a key press stands for: a lower-case letter, a digit, or another key name.
     * @param {{key: string, code?: string}} event - A keydown event.
     * @returns {string}
     */
    const keyOf = (event) => {
        const digit = DIGIT_CODE.exec(event.code || '');
        return digit ? digit[1] : String(event.key || '').toLowerCase();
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

    root.FPNavShortcuts = { WINDOW_MS, keyOf, createReader };
})(typeof window === 'undefined' ? globalThis : window);
