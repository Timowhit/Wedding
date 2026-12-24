import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** Loads public/js/nav-shortcuts.js as the browser would, and returns what it exposes. */
const load = () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../../public/js/nav-shortcuts.js', import.meta.url), 'utf8'), {
        window
    });
    return window.FPNavShortcuts;
};

const { WINDOW_MS, keyOf, createReader, createLeaveGuard } = load();
const SHORTCUTS = { gl: '/guests', gb: '/budget', g2: '/checklist', p1: '/', m2: '/vendors', ab: '/hotels' };

/** A keydown as the browser reports it: `key` is the character, `code` the key's place. */
const press = (key, extra = {}) => ({
    key,
    code: /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : '',
    ...extra
});
const shift = (key) => press(key.toUpperCase(), { shiftKey: true });
const SHIFT = { key: 'Shift', code: 'ShiftLeft', shiftKey: true };

/** Feeds key presses one millisecond apart (or `gap` apart) and returns the last result. */
const type = (presses, { gap = 1, shortcuts = SHORTCUTS } = {}) => {
    const read = createReader(shortcuts);
    let result = null;
    presses.forEach((event, i) => {
        result = read(event, 1000 + i * gap);
    });
    return result;
};

describe('menu shortcuts (public/js/nav-shortcuts.js)', () => {
    it("a page's two keys, one after the other, open that page", () => {
        assert.equal(type([press('g'), press('l')]), '/guests');
        assert.equal(type([press('g'), press('b')]), '/budget');
        assert.equal(type([press('a'), press('b')]), '/hotels', 'any first key, not only "g"');
        assert.equal(type([press('m'), { key: '2', code: 'Digit2' }]), '/vendors', 'a group letter and a number');
        assert.equal(type([press('b'), press('a')]), null, 'the order matters');
    });

    it('works with capitals: Shift held for either key, or Caps Lock', () => {
        assert.equal(type([SHIFT, shift('g'), press('l')]), '/guests', 'Shift+G, then l');
        assert.equal(type([press('g'), SHIFT, shift('l')]), '/guests', 'g, then Shift+L');
        assert.equal(type([SHIFT, shift('g'), SHIFT, shift('l')]), '/guests', 'Shift+G, then Shift+L');
        assert.equal(type([press('G'), press('L')]), '/guests', 'Caps Lock');
    });

    it('takes a digit from the key pressed, whatever the keyboard types for it', () => {
        assert.equal(type([press('g'), { key: '2', code: 'Digit2' }]), '/checklist');
        assert.equal(type([press('g'), { key: 'é', code: 'Digit2' }]), '/checklist', 'French keyboard, no Shift');
        assert.equal(type([press('g'), SHIFT, { key: '2', code: 'Digit2', shiftKey: true }]), '/checklist');
        assert.equal(type([press('g'), { key: '2', code: 'Numpad2' }]), '/checklist', 'number pad');
        assert.equal(keyOf({ key: 'ArrowDown', code: 'ArrowDown' }), 'arrowdown');
    });

    it('on a keyboard without Latin letters, takes the letter from the key pressed (CLD-038)', () => {
        // Russian ЙЦУКЕН: the G key types "п", the L key "д", the B key "и".
        assert.equal(
            type([
                { key: 'п', code: 'KeyG' },
                { key: 'д', code: 'KeyL' }
            ]),
            '/guests'
        );
        assert.equal(
            type([
                { key: 'П', code: 'KeyG', shiftKey: true },
                { key: 'и', code: 'KeyB' }
            ]),
            '/budget'
        );
        assert.equal(keyOf({ key: 'λ', code: 'KeyL' }), 'l', 'Greek');
        // A layout with its own Latin letters keeps them: AZERTY's A key (code KeyQ) types "a".
        assert.equal(keyOf({ key: 'a', code: 'KeyQ' }), 'a');
        assert.equal(keyOf({ key: 'ñ', code: 'Semicolon' }), 'ñ', 'a letter key outside A to Z is left as it is');
    });

    it('needs the first key, and the second soon after', () => {
        assert.equal(type([press('l')]), null);
        assert.equal(type([press('g'), press('l')], { gap: WINDOW_MS }), null, 'too slow');
        assert.equal(type([press('g'), press('l')], { gap: WINDOW_MS - 1 }), '/guests', 'just in time');
        assert.equal(type([press('g'), press('x'), press('l')]), null, 'another key in between cancels it');
        assert.equal(type([press('g'), press('g'), press('l')]), '/guests', 'a second "g" starts again');
        assert.equal(
            type([press('a'), press('g'), press('l')]),
            '/guests',
            'a first key right after another starts again'
        );
    });

    it('uses each first key once, and a held key counts as one press', () => {
        const read = createReader(SHORTCUTS);
        assert.equal(read(press('g'), 1), null);
        assert.equal(read(press('l'), 2), '/guests');
        assert.equal(read(press('b'), 3), null, 'a second key without a new "g" does nothing');
        assert.equal(type([press('g'), press('g', { repeat: true }), press('l')]), '/guests');
    });

    it('leaves Ctrl, Alt and Cmd combinations to the browser and screen readers', () => {
        assert.equal(type([press('g'), press('l', { ctrlKey: true })]), null);
        assert.equal(type([press('g'), press('l', { metaKey: true })]), null);
        assert.equal(type([press('g', { altKey: true }), press('l')]), null);
    });

    it('ignores keys that are not shortcuts, including names inherited from objects', () => {
        assert.equal(type([press('g'), { key: 'Enter', code: 'Enter' }]), null);
        assert.equal(type([press('g'), press('l')], { shortcuts: {} }), null);
        assert.equal(type([press('g'), { key: 'constructor', code: '' }]), null);
    });
});

describe('shortcuts ask before leaving unsent changes (CLD-038)', () => {
    const asker = (answer) => {
        const asked = [];
        return { asked, ask: (message) => (asked.push(message), answer) };
    };

    it('leaves without asking when no form was changed', () => {
        const { asked, ask } = asker(false);
        assert.equal(createLeaveGuard(ask, 'Leave?').mayLeave(), true);
        assert.deepEqual(asked, []);
    });

    it('asks once a form has changes, and follows the answer', () => {
        const form = {};
        const no = asker(false);
        const stay = createLeaveGuard(no.ask, 'Leave?');
        stay.changed(form);
        assert.equal(stay.mayLeave(), false);
        assert.deepEqual(no.asked, ['Leave?']);
        const yes = asker(true);
        const go = createLeaveGuard(yes.ask, 'Leave?');
        go.changed(form);
        assert.equal(go.mayLeave(), true);
    });

    it('a form that was sent or reset no longer counts; another changed one still does', () => {
        const { asked, ask } = asker(false);
        const guard = createLeaveGuard(ask, 'Leave?');
        const first = {};
        const second = {};
        guard.changed(first);
        guard.changed(first);
        guard.done(first);
        assert.equal(guard.mayLeave(), true);
        guard.changed(first);
        guard.changed(second);
        guard.done(first);
        assert.equal(guard.mayLeave(), false);
        assert.equal(asked.length, 1);
    });

    it('offline, opens only a page saved on this device; online, always (CLD-038)', async () => {
        const { createOfflineCheck } = load();
        const saved = new Set(['https://app.test/schedule']);
        const find = async (url) => (saved.has(url) ? { url } : undefined);
        let online = true;
        const mayOpen = createOfflineCheck(() => online, find);
        assert.equal(await mayOpen('https://app.test/guests'), true, 'online: every page');
        online = false;
        assert.equal(await mayOpen('https://app.test/schedule'), true);
        assert.equal(await mayOpen('https://app.test/guests'), false, 'not saved: stays');
        const failing = createOfflineCheck(
            () => false,
            () => Promise.reject(new Error('no storage'))
        );
        assert.equal(await failing('https://app.test/guests'), true, 'a failed lookup lets the page open');
        assert.equal(await createOfflineCheck(() => false, null)('https://app.test/guests'), true, 'no cache API');
    });
});
