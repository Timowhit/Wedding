/**
 * Settings > Menu: when the page draws itself again to show a saved change (wired up in app.js).
 * The person answers once, on their first move of a page to another group, whether menu changes
 * show straight away or only after they reload; the answer is kept on their account
 * (users.menu_live). Pure rules, with no DOM, so tests can run them without a browser.
 * Exposed as window.FPMenuLive; loaded before app.js.
 */
(function (root) {
    'use strict';

    /**
     * Whether to ask the question now: the person has not answered, they just moved a page to
     * another group, and the question is not already showing.
     * @param {{mode: string, moved: boolean, open: boolean}} state - `mode` is 'now', 'reload' or 'ask'.
     * @returns {boolean}
     */
    const shouldAsk = (state) => state.mode === 'ask' && state.moved === true && state.open !== true;

    /**
     * Whether to draw the page again now. Only for someone who chose "straight away", after a
     * change, never while the question is open, and never while a change is still waiting or
     * being sent (the save after it redraws instead, so nothing typed is lost).
     * @param {{mode: string, changed: boolean, asking: boolean, unsaved: boolean}} state
     * @returns {boolean}
     */
    const shouldRedraw = (state) =>
        state.mode === 'now' && state.changed === true && state.asking !== true && state.unsaved !== true;

    root.FPMenuLive = { shouldAsk, shouldRedraw };
})(typeof window === 'undefined' ? globalThis : window);
