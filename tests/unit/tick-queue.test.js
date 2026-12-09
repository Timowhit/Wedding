import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { formatTime } from '../../src/utils/format.js';

const A = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
const B = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
const C = '9c8b7a6d-5e4f-4321-8abc-def012345678';
const NOW = Date.UTC(2027, 5, 12, 18, 0);
const HOUR = 60 * 60 * 1000;

/**
 * Loads public/js/tick-queue.js as the browser would, and returns what it exposes. Results are
 * copied into this realm, so deepEqual compares values, not the sandbox's Object prototype.
 */
const load = () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../../public/js/tick-queue.js', import.meta.url), 'utf8'), {
        window,
        URL,
        Intl
    });
    const plain = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
    return Object.fromEntries(
        Object.entries(window.FPTickQueue).map(([name, value]) => [
            name,
            typeof value === 'function' ? (...args) => plain(value(...args)) : value
        ])
    );
};

describe('day-of tick queue (public/js/tick-queue.js)', () => {
    const queue = load();

    it('keys each wedding separately', () => {
        assert.equal(queue.queueKey(A), `fp-dayof-queue:${A}`);
        assert.notEqual(queue.queueKey(A), queue.queueKey(B));
    });

    it('reads a stored queue, dropping anything malformed, tampered or older than two days', () => {
        const stored = JSON.stringify({
            [A]: { done: true, at: NOW - HOUR },
            [B]: { done: 'yes', at: NOW },
            'not-an-id': { done: true, at: NOW },
            [C]: { done: false, at: NOW - 3 * 24 * HOUR }
        });
        assert.deepEqual(queue.parseQueue(stored, NOW), { [A]: { done: true, at: NOW - HOUR } });
        assert.deepEqual(queue.parseQueue(null, NOW), {});
        assert.deepEqual(queue.parseQueue('{broken', NOW), {});
        assert.deepEqual(queue.parseQueue('[1,2]', NOW), {});
        assert.deepEqual(queue.parseQueue('null', NOW), {});
    });

    it('keeps only the latest choice per item: tick then undo offline sends the undo', () => {
        let q = queue.addTick({}, A, true, NOW);
        q = queue.addTick(q, B, true, NOW + 1);
        q = queue.addTick(q, A, false, NOW + 2);
        assert.deepEqual(q, { [A]: { done: false, at: NOW + 2 }, [B]: { done: true, at: NOW + 1 } });
    });

    it('drops sent entries, but not one ticked again while it was being sent', () => {
        const sent = [
            { id: A, at: NOW },
            { id: B, at: NOW }
        ];
        const now = { [A]: { done: true, at: NOW }, [B]: { done: false, at: NOW + 5 } };
        assert.deepEqual(queue.removeHandled(now, sent), { [B]: { done: false, at: NOW + 5 } });
    });

    it('reads the server’s answer to a tick', () => {
        const at = (url, status = 200) => queue.outcomeOf({ ok: status < 400, status, url: `http://h${url}` });
        assert.equal(at('/schedule/day?updated=1'), 'sent');
        assert.equal(at('/login'), 'signIn', 'expired session: keep the ticks');
        assert.equal(at('/schedule/x/done', 404), 'refused', 'the item is gone');
        assert.equal(at('/schedule'), 'refused', 'a viewer now: redirected away');
        assert.equal(at('/schedule/x/done', 403), 'refused');
        assert.equal(at('/schedule/x/done', 503), 'retry', 'server trouble: try again later');
    });

    it('finds the form token in a page, or null', () => {
        assert.equal(queue.csrfFrom('<input type="hidden" name="_csrf" value="abc123">'), 'abc123');
        assert.equal(queue.csrfFrom('<p>no forms</p>'), null);
    });

    it('shows the list with waiting ticks applied: progress and next item follow', () => {
        const page = [
            { id: A, done: false },
            { id: B, done: false },
            { id: C, done: true }
        ];
        const view = queue.applyQueue(page, { [A]: { done: true, at: NOW } });
        assert.deepEqual(view.items, [
            { id: A, done: true, pending: true },
            { id: B, done: false, pending: false },
            { id: C, done: true, pending: false }
        ]);
        assert.equal(view.nextId, B);
        assert.equal(view.doneCount, 2);
        const all = queue.applyQueue(page, { [A]: { done: true, at: NOW }, [B]: { done: true, at: NOW } });
        assert.equal(all.nextId, null);
        assert.equal(all.doneCount, 3);
        assert.deepEqual(queue.applyQueue(page, { [C]: { done: false, at: NOW } }).items[2], {
            id: C,
            done: false,
            pending: true
        });
    });

    it('lands where the server would after a tick sent straight away: the next item, or the undone one', () => {
        const page = [
            { id: A, done: false },
            { id: B, done: false }
        ];
        const ticked = queue.applyQueue(page, { [A]: { done: true, at: NOW } });
        assert.equal(queue.pageAfterTick(ticked, A, true), `/schedule/day?updated=1#item-${B}`);
        const allDone = queue.applyQueue(page, { [A]: { done: true, at: NOW }, [B]: { done: true, at: NOW } });
        assert.equal(queue.pageAfterTick(allDone, B, true), '/schedule/day?updated=1');
        const undone = queue.applyQueue(page, { [A]: { done: false, at: NOW } });
        assert.equal(queue.pageAfterTick(undone, A, false), `/schedule/day?updated=1#item-${A}`);
    });

    it('says when a page was saved in the page language and the wedding’s time zone, as the server writes times (CLD-047)', () => {
        // 23:05 UTC on 12 June 2027 is 7:05 PM in New York and 11:05 AM the next day in Auckland.
        const saved = Date.UTC(2027, 5, 12, 23, 5);
        const zone = 'America/New_York';
        for (const lang of ['en', 'es', 'fr', 'pt'])
            assert.equal(queue.savedTimeText(saved, saved, { lang, timeZone: zone }), formatTime('19:05', lang), lang);
        assert.equal(
            queue.savedTimeText(saved, saved, { lang: 'en', timeZone: 'Pacific/Auckland' }),
            formatTime('11:05', 'en')
        );
        // Midnight and noon read as the schedule writes them, never 00:xx PM.
        const midnight = Date.UTC(2027, 5, 13, 4, 0);
        assert.equal(
            queue.savedTimeText(midnight, midnight, { lang: 'en', timeZone: zone }),
            formatTime('00:00', 'en')
        );
        assert.equal(
            queue.savedTimeText(midnight, midnight, { lang: 'es', timeZone: zone }),
            formatTime('00:00', 'es')
        );
        const noon = Date.UTC(2027, 5, 12, 16, 0);
        assert.equal(queue.savedTimeText(noon, noon, { lang: 'en', timeZone: zone }), formatTime('12:00', 'en'));
    });

    it('names the day when the page was saved on another day in the wedding’s time zone', () => {
        const saved = Date.UTC(2027, 5, 12, 23, 5); // Saturday 7:05 PM in New York
        const zone = 'America/New_York';
        // 1:00 AM New York time on Sunday: a new day there, though still the same UTC day as nothing.
        const nextMorning = Date.UTC(2027, 5, 13, 5, 0);
        const text = queue.savedTimeText(saved, nextMorning, { lang: 'en', timeZone: zone });
        assert.match(text, /Sat/);
        assert.ok(text.includes(formatTime('19:05', 'en')), text);
        // Three hours later in New York is still Saturday evening there, though Sunday in UTC.
        const sameEvening = Date.UTC(2027, 5, 13, 2, 0);
        assert.equal(
            queue.savedTimeText(saved, sameEvening, { lang: 'en', timeZone: zone }),
            formatTime('19:05', 'en')
        );
    });

    it('falls back to the device’s own zone and language when the page names none or a bad one', () => {
        const saved = Date.UTC(2027, 5, 12, 23, 5);
        for (const options of [{}, { lang: 'xx-invalid-!!', timeZone: 'Not/AZone' }]) {
            const text = queue.savedTimeText(saved, saved, options);
            assert.equal(typeof text, 'string');
            assert.match(text, /\d{1,2}[:.h]\d{2}/);
        }
    });
});
