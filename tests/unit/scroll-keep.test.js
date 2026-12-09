import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const NOW = Date.UTC(2027, 5, 12, 18, 0);
const SECOND = 1000;

/** Loads public/js/scroll-keep.js as the browser would, and returns what it exposes. */
const load = () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../../public/js/scroll-keep.js', import.meta.url), 'utf8'), { window });
    return window.FPScrollKeep;
};

const page = (overrides = {}) => ({ path: '/checklist', now: NOW, hasHash: false, hasErrors: false, ...overrides });

describe('keep the scroll position after a form posts (public/js/scroll-keep.js)', () => {
    const { noteFor, restoreTo, MAX_AGE_MS } = load();

    it('puts the same page back where it was after the redirect', () => {
        const note = noteFor('/checklist', 1234.6, NOW - 2 * SECOND);
        assert.equal(restoreTo(note, page()), 1235);
    });

    it('stores only the path, the position and the time', () => {
        assert.deepEqual(Object.keys(JSON.parse(noteFor('/guests', 10, NOW))).sort(), ['at', 'path', 'y']);
    });

    it('leaves a different page at the top (a form that leads elsewhere)', () => {
        const note = noteFor('/guests', 800, NOW);
        assert.equal(restoreTo(note, page({ path: '/guests/new' })), null);
        assert.equal(restoreTo(note, page({ path: '/' })), null);
    });

    it('leaves a page with form errors at the top, so the error summary is seen', () => {
        assert.equal(restoreTo(noteFor('/checklist', 800, NOW), page({ hasErrors: true })), null);
    });

    it('lets a #link win over the old position', () => {
        assert.equal(restoreTo(noteFor('/checklist', 800, NOW), page({ hasHash: true })), null);
    });

    it('ignores an old note, so a page opened later never jumps', () => {
        assert.equal(restoreTo(noteFor('/checklist', 800, NOW - MAX_AGE_MS), page()), 800, 'at the limit');
        assert.equal(restoreTo(noteFor('/checklist', 800, NOW - MAX_AGE_MS - 1), page()), null);
        assert.equal(restoreTo(noteFor('/checklist', 800, NOW + SECOND), page()), null, 'clock moved back');
    });

    it('treats the top of the page, missing and tampered notes as nothing to restore', () => {
        assert.equal(restoreTo(noteFor('/checklist', 0, NOW), page()), null);
        assert.equal(restoreTo(noteFor('/checklist', -50, NOW), page()), null);
        for (const text of [
            null,
            '',
            'not json',
            '[]',
            'null',
            '{"path":"/checklist","y":"800","at":0}',
            JSON.stringify({ path: '/checklist', y: 800 }),
            JSON.stringify({ path: '/checklist', y: 800, at: 'yesterday' })
        ]) {
            assert.equal(restoreTo(text, page()), null, String(text));
        }
    });
});

describe('notices float over the page', () => {
    const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8');
    const head = readFileSync(new URL('../../src/views/partials/head.ejs', import.meta.url), 'utf8');

    it('take no room in the page when scripts run, and stay in the page without them', () => {
        const scripted = css.match(/@media \(scripting: enabled\) \{([\s\S]*?)\n\}/);
        assert.ok(scripted, 'a (scripting: enabled) block exists');
        assert.match(scripted[1], /\.flash \{[^}]*position: fixed;/);
        const base = css.match(/\n\.flash \{([^}]*)\}/);
        assert.doesNotMatch(
            base[1],
            /position: fixed/,
            'without scripts a notice cannot be closed, so it must not cover the page'
        );
    });

    it('scroll-keep.js loads before app.js, which uses it', () => {
        assert.ok(head.indexOf('/js/scroll-keep.js') > 0);
        assert.ok(head.indexOf('/js/scroll-keep.js') < head.indexOf('/js/app.js'));
    });
});

describe('Settings > Menu redrawing itself after a saved change (public/js/scroll-keep.js)', () => {
    const { noteFor, restoreTo, redrawnFrom, MAX_AGE_MS } = load();
    const menu = (overrides = {}) => page({ path: '/settings/navigation', ...overrides });
    // The script runs in its own context, so its objects are compared by their fields.
    const redrawn = (note, at) => {
        const result = redrawnFrom(note, at);
        return result === null ? null : { ...result };
    };

    it('gives focus back to the field that had it, and keeps the scroll position', () => {
        const note = noteFor('/settings/navigation', 900, NOW - SECOND, { focus: 'nav-group-budget', redrawn: true });
        assert.deepEqual(redrawn(note, menu()), { focus: 'nav-group-budget' });
        assert.equal(restoreTo(note, menu()), 900);
    });

    it('a redraw at the top of the page still counts, with or without a field to focus', () => {
        assert.deepEqual(redrawn(noteFor('/settings/navigation', 0, NOW, { redrawn: true }), menu()), {
            focus: null
        });
    });

    it('an ordinary form post is not a redraw', () => {
        assert.equal(redrawnFrom(noteFor('/settings/navigation', 500, NOW), menu()), null);
    });

    it('never for another page, an old note or a broken one', () => {
        const note = noteFor('/settings/navigation', 10, NOW, { focus: 'nav-pin-guests', redrawn: true });
        assert.equal(redrawnFrom(note, menu({ path: '/guests' })), null);
        assert.equal(redrawnFrom(note, menu({ now: NOW + MAX_AGE_MS + 1 })), null);
        assert.equal(redrawnFrom('{not json', menu()), null);
        assert.equal(redrawnFrom(null, menu()), null);
    });

    it('stores only an element id as the focus, nothing a form held', () => {
        for (const focus of ['', 'a b', '"><img>', 'x'.repeat(200), 42]) {
            const stored = JSON.parse(noteFor('/settings/navigation', 0, NOW, { focus, redrawn: true }));
            assert.equal('focus' in stored, false, `refused ${String(focus).slice(0, 10)}`);
        }
        const tampered = JSON.stringify({ path: '/settings/navigation', y: 0, at: NOW, redrawn: true, focus: '<b>' });
        assert.deepEqual(redrawn(tampered, menu()), { focus: null });
    });
});
