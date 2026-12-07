/**
 * Day-of ticks made without a connection (see the "Offline day-of ticks" part of app.js).
 * Pure helpers, kept apart so tests can run them without a browser. A queue is one wedding's
 * pending ticks on this device: { [itemId]: { done: boolean, at: number } }, stored in
 * localStorage under queueKey(weddingId). Only ids and true/false are kept: no names or notes.
 */
(function (root) {
    'use strict';

    const KEY_PREFIX = 'fp-dayof-queue:';
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    // A tick nobody managed to send within two days belongs to a past event (or a rehearsal).
    const MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;

    /** @param {string} weddingId @returns {string} */
    const queueKey = (weddingId) => `${KEY_PREFIX}${weddingId}`;

    /**
     * Parses a stored queue, keeping only well-formed, recent entries.
     * @param {string|null} text - What localStorage holds.
     * @param {number} now - Date.now().
     * @returns {Object<string, {done: boolean, at: number}>}
     */
    const parseQueue = (text, now) => {
        let raw;
        try {
            raw = JSON.parse(text ?? '{}');
        } catch {
            return {};
        }
        const queue = {};
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return queue;
        Object.keys(raw).forEach((id) => {
            const entry = raw[id];
            if (!UUID.test(id) || !entry || typeof entry.done !== 'boolean') return;
            if (!Number.isFinite(entry.at) || now - entry.at > MAX_AGE_MS) return;
            queue[id] = { done: entry.done, at: entry.at };
        });
        return queue;
    };

    /**
     * Records a tick (done) or an undo. The latest choice for an item replaces any earlier one.
     * @returns {Object} A new queue.
     */
    const addTick = (queue, itemId, done, now) => ({ ...queue, [itemId]: { done, at: now } });

    /**
     * Drops the entries that were sent or refused, unless the item was ticked again since (its
     * `at` changed while the request was on its way).
     * @param {Object} queue - The queue as it is now.
     * @param {Array<{id: string, at: number}>} handled
     * @returns {Object} A new queue.
     */
    const removeHandled = (queue, handled) => {
        const next = { ...queue };
        handled.forEach(({ id, at }) => {
            if (next[id] && next[id].at === at) delete next[id];
        });
        return next;
    };

    /**
     * What a sent tick's response means. The server answers a tick with a redirect back to day-of
     * mode, which fetch follows.
     * @param {{ok: boolean, status: number, url: string}} response
     * @returns {'sent'|'signIn'|'refused'|'retry'}
     *   refused: the item is gone or this person may no longer tick (dropped, and said so);
     *   retry: a server error, tried again later.
     */
    const outcomeOf = (response) => {
        const path = new URL(response.url, 'http://x').pathname;
        if (path === '/login') return 'signIn';
        if (response.status >= 500) return 'retry';
        if (response.ok && path === '/schedule/day') return 'sent';
        return 'refused';
    };

    /**
     * The form token in a page's HTML, or null (a page without forms: this person cannot tick).
     * @param {string} html
     * @returns {string|null}
     */
    const csrfFrom = (html) => {
        const match = /name="_csrf" value="([^"]+)"/.exec(html);
        return match ? match[1] : null;
    };

    /**
     * How the day-of list looks with the queue applied on top of the page.
     * @param {Array<{id: string, done: boolean}>} items - In list order, as the page shows them.
     * @param {Object} queue
     * @returns {{items: Array<{id: string, done: boolean, pending: boolean}>, nextId: string|null, doneCount: number}}
     */
    const applyQueue = (items, queue) => {
        const shown = items.map((item) => {
            const entry = queue[item.id];
            return { id: item.id, done: entry ? entry.done : item.done, pending: Boolean(entry) };
        });
        const next = shown.find((item) => !item.done);
        return {
            items: shown,
            nextId: next ? next.id : null,
            doneCount: shown.filter((item) => item.done).length
        };
    };

    /**
     * Where day-of mode lands after a tick sent straight away, as the server's own redirect would
     * (fetch drops the #fragment of a redirect): on the item after a tick, on the item itself after
     * an undo.
     * @param {{nextId: string|null}} view - applyQueue's result with the tick applied.
     * @param {string} itemId
     * @param {boolean} done
     * @returns {string}
     */
    const pageAfterTick = (view, itemId, done) => {
        const anchor = done ? view.nextId : itemId;
        return `/schedule/day?updated=1${anchor ? `#item-${anchor}` : ''}`;
    };

    root.FPTickQueue = {
        KEY_PREFIX,
        queueKey,
        parseQueue,
        addTick,
        removeHandled,
        outcomeOf,
        csrfFrom,
        applyQueue,
        pageAfterTick
    };
})(typeof window === 'undefined' ? globalThis : window);
