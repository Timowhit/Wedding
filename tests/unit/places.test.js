import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { translate, translateParts } from '../../src/i18n/index.js';
import { placeText } from '../../src/utils/view-helpers.js';
import { PLACES } from '../../src/utils/places.js';

/*
 * When a message names a page ("Delete one on the Templates page first"), the page name is a
 * link for someone who can open it (notes/future/2026-12-09-place-links.md, REQ-098).
 */
const planner = { user: { id: 'u1', isPlanner: true } };
const couple = { user: { id: 'u2', isPlanner: false } };
const signedOut = { user: null };

describe('place links in messages', () => {
    it('plain t() shows only the words, so emails, logs and JSON never show the mark', () => {
        assert.equal(
            translate('en', 'templates.limit', { max: 50 }),
            'You can keep up to 50 templates. Delete one on the Templates page first.'
        );
        assert.deepEqual(translateParts('en', 'templates.limit', { max: 50 }), [
            { text: 'You can keep up to 50 templates. Delete one on the ' },
            { text: 'Templates page', place: 'templates' },
            { text: ' first.' }
        ]);
    });

    it('makes the marked words a link for a person who can open the page', () => {
        assert.equal(
            placeText('fr', 'agency.joinWeddingsHint', {}, planner),
            'Vous pouvez partir à tout moment depuis la <a href="/agency">page Entreprise</a>.'
        );
        assert.match(
            placeText('en', 'business.drill.inputHoursDefault', { hours: 120 }, planner),
            /^120 \(the default; set yours in <a href="\/settings#business-heading">Settings<\/a>\)$/
        );
    });

    it('keeps plain words for someone who cannot open it, or nobody signed in', () => {
        assert.equal(
            placeText('en', 'agency.joinWeddingsHint', {}, couple),
            'You can leave at any time from the Company page.'
        );
        assert.equal(
            placeText('es', 'unsubscribe.later', {}, signedOut),
            'Puedes volver a activarlos en Ajustes cuando quieras.'
        );
        assert.match(
            placeText('es', 'unsubscribe.later', {}, couple),
            /<a href="\/settings#notifications-heading">Ajustes<\/a>/
        );
    });

    it('escapes values, and a value can never make a link of its own', () => {
        const html = placeText('en', 'invoices.noClients', { number: '<b>[x](place:templates)</b>' }, planner);
        assert.match(html, /&lt;b&gt;\[x\]\(place:templates\)&lt;\/b&gt;/);
        assert.equal((html.match(/<a /g) ?? []).length, 1, 'only the translation’s own mark');
        assert.match(html, /<a href="\/settings#invite-heading">Settings<\/a>/);
    });

    it('text without marks comes back escaped and unchanged', () => {
        assert.equal(placeText('en', 'action.delete', {}, planner), 'Delete');
        assert.equal(placeText('en', 'no.such.key', {}, planner), 'no.such.key');
    });

    it('every place points at a page of the app', () => {
        for (const [id, place] of Object.entries(PLACES)) {
            assert.match(place.href, /^\/[a-z]/, id);
            assert.equal(typeof place.can, 'function', id);
        }
    });
});
