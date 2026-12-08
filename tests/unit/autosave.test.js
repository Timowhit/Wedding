import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

/** Loads public/js/autosave.js as the browser would and returns its factory. */
const load = () => {
    const window = {};
    vm.runInNewContext(readFileSync(new URL('../../public/js/autosave.js', import.meta.url), 'utf8'), {
        window,
        Promise
    });
    return window.FPAutosave.createAutosave;
};

/** Fake timers: `tick(ms)` runs what is due, in order. */
const fakeTimers = () => {
    let now = 0;
    let nextId = 1;
    const due = new Map();
    return {
        set: (fn, ms) => {
            const id = nextId++;
            due.set(id, { at: now + ms, fn });
            return id;
        },
        clear: (id) => due.delete(id),
        tick(ms) {
            now += ms;
            for (const [id, entry] of [...due].sort((a, b) => a[1].at - b[1].at)) {
                if (entry.at <= now) {
                    due.delete(id);
                    entry.fn();
                }
            }
        }
    };
};

/** A send whose answers the test releases one by one. */
const controlledSend = () => {
    const calls = [];
    const send = () =>
        new Promise((resolve, reject) => {
            calls.push({ resolve, reject });
        });
    return { send, calls };
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

const setup = (overrides = {}) => {
    const createAutosave = load();
    const timers = fakeTimers();
    const { send, calls } = controlledSend();
    const states = [];
    const saver = createAutosave({ send, timers, onState: (state) => states.push(state), ...overrides });
    return { saver, timers, calls, states };
};

describe('settings auto-save (public/js/autosave.js)', () => {
    it('waits for a pause, then saves once for a burst of changes', async () => {
        const { saver, timers, calls, states } = setup();
        saver.schedule(800);
        timers.tick(500);
        saver.schedule(800);
        timers.tick(500);
        assert.equal(calls.length, 0, 'still typing');
        assert.equal(saver.hasUnsaved(), true);
        timers.tick(300);
        assert.equal(calls.length, 1);
        calls[0].resolve({ ok: true });
        await settle();
        assert.deepEqual(states, ['saving', 'saved']);
        assert.equal(saver.hasUnsaved(), false);
    });

    it('never has two saves in flight: a change made meanwhile is sent after the first answer', async () => {
        const { saver, timers, calls, states } = setup();
        saver.schedule(300);
        timers.tick(300);
        saver.schedule(300);
        timers.tick(300);
        assert.equal(calls.length, 1, 'the second waits for the first');
        calls[0].resolve({ ok: true });
        await settle();
        assert.equal(calls.length, 2, 'then the newer values go');
        assert.deepEqual(states, ['saving', 'saving'], 'no "Saved" for values already out of date');
        calls[1].resolve({ ok: true });
        await settle();
        assert.equal(states.at(-1), 'saved');
    });

    it('a failed save (network error or refusal) keeps the change marked unsaved', async () => {
        const { saver, timers, calls, states } = setup();
        saver.schedule(300);
        timers.tick(300);
        calls[0].reject(new Error('offline'));
        await settle();
        assert.equal(states.at(-1), 'failed');
        assert.equal(saver.hasUnsaved(), true);

        saver.flush();
        calls[1].resolve({ ok: false });
        await settle();
        assert.equal(states.at(-1), 'failed', 'a 400 or a sign-in page is a failure too');

        saver.flush();
        calls[2].resolve({ ok: true });
        await settle();
        assert.equal(states.at(-1), 'saved');
        assert.equal(saver.hasUnsaved(), false);
    });

    it('a send that throws is a failure, not a crash', async () => {
        const createAutosave = load();
        const states = [];
        const saver = createAutosave({
            send: () => {
                throw new Error('no fetch');
            },
            timers: fakeTimers(),
            onState: (state) => states.push(state)
        });
        saver.flush();
        await settle();
        assert.deepEqual(states, ['saving', 'failed']);
    });

    it('sends nothing while the form is invalid or a choice is held for an explicit Save', () => {
        let valid = false;
        let held = false;
        const { saver, timers, calls, states } = setup({ isValid: () => valid, isHeld: () => held });
        saver.schedule(300);
        timers.tick(300);
        assert.deepEqual(states, ['invalid']);
        valid = true;
        held = true;
        saver.schedule(300);
        timers.tick(300);
        assert.equal(states.at(-1), 'held');
        assert.equal(calls.length, 0);
        assert.equal(saver.hasUnsaved(), true, 'leaving now would lose the change');
    });

    it('flush sends a waiting change at once (the Save button, or leaving the page)', () => {
        const { saver, calls } = setup();
        saver.schedule(800);
        assert.equal(saver.isWaiting(), true);
        saver.flush();
        assert.equal(calls.length, 1);
        assert.equal(saver.isWaiting(), false);
    });
});
