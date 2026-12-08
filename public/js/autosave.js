/**
 * Auto-save for settings forms marked [data-autosave] (wired up in app.js). This file holds the
 * timing and ordering rules only, with no DOM, so tests can drive them with fake timers.
 * - a change waits a moment (longer while typing), and later changes restart the wait
 * - one save at a time: a change made while one is in flight is sent after it, so an older
 *   request can never land after a newer one and undo it
 * - nothing is sent while the form is invalid or "held" (a choice that needs an explicit Save)
 * - after a failure the changes count as unsaved until a later save succeeds
 * Exposed as window.FPAutosave; loaded before app.js.
 */
(function () {
    'use strict';

    /**
     * @param {object} options
     * @param {function(): Promise<{ok: boolean}>} options.send - posts the form; resolves with the outcome
     * @param {function(string, object=): void} options.onState - 'saving', 'saved', 'failed', 'invalid' or 'held'
     * @param {function(): boolean} [options.isValid] - false keeps the changes unsent ('invalid')
     * @param {function(): boolean} [options.isHeld] - true keeps the changes for an explicit Save ('held')
     * @param {{set: Function, clear: Function}} [options.timers] - setTimeout and clearTimeout
     * @returns {{schedule: function(number): void, flush: function(): void, hasUnsaved: function(): boolean, isWaiting: function(): boolean}}
     */
    const createAutosave = function (options) {
        const timers = options.timers || {
            set: function (fn, ms) {
                return setTimeout(fn, ms);
            },
            clear: function (id) {
                clearTimeout(id);
            }
        };
        const isValid =
            options.isValid ||
            function () {
                return true;
            };
        const isHeld =
            options.isHeld ||
            function () {
                return false;
            };
        let timer = null;
        let inFlight = false;
        let again = false;
        let unsaved = false;

        const finish = function (state, result) {
            inFlight = false;
            if (again) {
                again = false;
                run();
                return;
            }
            if (state === 'failed') unsaved = true;
            options.onState(state, result || {});
        };

        const run = function () {
            timer = null;
            if (isHeld()) return options.onState('held', {});
            if (!isValid()) return options.onState('invalid', {});
            if (inFlight) {
                again = true;
                return;
            }
            inFlight = true;
            unsaved = false;
            options.onState('saving', {});
            let outcome;
            try {
                outcome = Promise.resolve(options.send());
            } catch (error) {
                outcome = Promise.reject(error);
            }
            outcome.then(
                function (result) {
                    finish(result && result.ok ? 'saved' : 'failed', result);
                },
                function () {
                    finish('failed');
                }
            );
        };

        return {
            /** A change was made: save it after `delay` ms unless another change comes first. */
            schedule: function (delay) {
                unsaved = true;
                if (timer !== null) timers.clear(timer);
                timer = timers.set(run, delay);
            },
            /** Save now (the Save button, or leaving the page with a change still waiting). */
            flush: function () {
                if (timer !== null) timers.clear(timer);
                run();
            },
            /** True while a change has not been saved: waiting, in flight, failed, invalid or held. */
            hasUnsaved: function () {
                return unsaved || inFlight;
            },
            /** True while a change is waiting for its timer (not yet sent). */
            isWaiting: function () {
                return timer !== null;
            }
        };
    };

    window.FPAutosave = { createAutosave: createAutosave };
})();
