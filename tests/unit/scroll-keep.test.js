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
