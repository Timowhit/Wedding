import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** Loads public/js/menu-live.js as the browser would, and returns what it exposes. */
const load = () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../../public/js/menu-live.js', import.meta.url), 'utf8'), { window });
    return window.FPMenuLive;
};

describe('Settings > Menu: when a saved change redraws the page (public/js/menu-live.js)', () => {
    const { shouldAsk, shouldRedraw } = load();
    const saved = (overrides = {}) => ({ mode: 'now', changed: true, asking: false, unsaved: false, ...overrides });

    it('asks on the first move of a page to another group, once', () => {
        assert.equal(shouldAsk({ mode: 'ask', moved: true, open: false }), true);
        assert.equal(shouldAsk({ mode: 'ask', moved: true, open: true }), false, 'already showing');
        assert.equal(shouldAsk({ mode: 'ask', moved: false, open: false }), false, 'a rename is not a move');
        assert.equal(shouldAsk({ mode: 'now', moved: true, open: false }), false, 'answered: straight away');
        assert.equal(shouldAsk({ mode: 'reload', moved: true, open: false }), false, 'answered: after a reload');
    });

    it('a moved page shows straight away once its save is done (regression: it needed a refresh)', () => {
        assert.equal(shouldRedraw(saved()), true);
    });

    it('waits while a change is still being sent or the question is open', () => {
        assert.equal(shouldRedraw(saved({ unsaved: true })), false);
        assert.equal(shouldRedraw(saved({ asking: true })), false);
        assert.equal(shouldRedraw(saved({ changed: false })), false, 'nothing changed since the page was drawn');
    });

    it('leaves the page as it is for "after I reload", and before the person has answered', () => {
        assert.equal(shouldRedraw(saved({ mode: 'reload' })), false);
        assert.equal(shouldRedraw(saved({ mode: 'ask' })), false);
    });
});
