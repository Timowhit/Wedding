/**
 * Menu shortcuts (Settings > Menu): "g", then within a moment the key a person chose for a page.
 * Pure helpers, kept apart from app.js so tests can run them without a browser; app.js decides
 * when a key press counts (never while typing in a field) and follows the link.
 */
(function (root) {
    'use strict';

    const PREFIX = 'g';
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
     * @param {Object<string, string>} shortcuts - Address of each page, by its key.
     * @returns {(event: {key: string, code?: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean}, now: number) => string|null}
     *   Called with each keydown that may count; returns the page's address when the press
     *   completes a shortcut, otherwise null.
     */
    const createReader = (shortcuts) => {
        let armedAt = null;
        return (event, now) => {
            // Ctrl, Alt and Cmd belong to the browser and screen readers.
            if (event.ctrlKey || event.metaKey || event.altKey) return null;
            if (MODIFIERS.has(event.key)) return null;
            const key = keyOf(event);
            const armed = armedAt !== null && now - armedAt < WINDOW_MS;
            armedAt = null;
            if (armed && Object.prototype.hasOwnProperty.call(shortcuts, key)) return shortcuts[key];
            if (key === PREFIX) armedAt = now;
            return null;
        };
    };

    root.FPNavShortcuts = { PREFIX, WINDOW_MS, keyOf, createReader };
})(typeof window === 'undefined' ? globalThis : window);
