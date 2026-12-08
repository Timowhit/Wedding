import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    MAX_STREAK,
    STREAK_WINDOW_MS,
    celebrationFor,
    flashDurationFor,
    nextStreak
} from '../../src/utils/celebrate.js';

describe('task celebrations', () => {
    it('celebrates every completed task, and names the milestone just crossed', () => {
        assert.deepEqual(celebrationFor({ done: 1, total: 10 }), { done: 1, total: 10, pct: 10, milestone: null });
        assert.deepEqual(celebrationFor({ done: 3, total: 10 }), { done: 3, total: 10, pct: 30, milestone: 25 });
        assert.deepEqual(celebrationFor({ done: 5, total: 10 }), { done: 5, total: 10, pct: 50, milestone: 50 });
        assert.deepEqual(celebrationFor({ done: 6, total: 10 }), { done: 6, total: 10, pct: 60, milestone: null });
        assert.deepEqual(celebrationFor({ done: 10, total: 10 }), { done: 10, total: 10, pct: 100, milestone: 100 });
    });

    it('a jump past several milestones names the highest; a single task is 100%', () => {
        assert.equal(celebrationFor({ done: 2, total: 3 }).milestone, 50);
        assert.equal(celebrationFor({ done: 1, total: 1 }).milestone, 100);
    });

    it('milestones follow the rounded percentage people see', () => {
        assert.equal(celebrationFor({ done: 47, total: 63 }).milestone, 75, '47/63 shows 75%');
        assert.equal(celebrationFor({ done: 48, total: 63 }).milestone, null);
    });
});

describe('quick successive ticks', () => {
    const wedding = 'w1';

    it('a tick within the window grows the streak; a slow one, the first or another wedding starts again', () => {
        const first = nextStreak(undefined, { weddingId: wedding, now: 1000 });
        assert.deepEqual(first, { weddingId: wedding, at: 1000, count: 1 });
        const second = nextStreak(first, { weddingId: wedding, now: 1000 + STREAK_WINDOW_MS });
        assert.equal(second.count, 2, 'exactly at the window still counts');
        assert.equal(nextStreak(second, { weddingId: wedding, now: second.at + STREAK_WINDOW_MS + 1 }).count, 1);
        assert.equal(nextStreak(second, { weddingId: 'w2', now: second.at + 10 }).count, 1);
        assert.equal(nextStreak(second, { weddingId: wedding, now: second.at - 10 }).count, 1, 'a clock going back');
    });

    it('stops stacking at MAX_STREAK', () => {
        let streak = null;
        for (let i = 0; i < MAX_STREAK + 3; i += 1) streak = nextStreak(streak, { weddingId: wedding, now: i * 100 });
        assert.equal(streak.count, MAX_STREAK);
    });

    it('the notice clears sooner with every quick tick, but stays readable', () => {
        const times = [1, 2, 3, 4, 5].map(flashDurationFor);
        assert.equal(times[0], 4000, 'a single tick keeps the usual time');
        times.slice(1).forEach((ms, i) => assert.ok(ms <= times[i], `${ms} after ${times[i]}`));
        assert.ok(times[1] < times[0]);
        assert.ok(Math.min(...times) >= 1000);
    });
});

describe('confetti layout', () => {
    // Regression: the small burst showed only the first nine pieces, all in the left half.
    it('the small burst reaches across the whole width', () => {
        const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8');
        const hidden = /\.celebrate:not\(\.celebrate--milestone\) \.celebrate__confetti span:nth-child\(([^)]+)\)/.exec(
            css
        )[1];
        const shown = (n) => (hidden === 'even' ? n % 2 === 1 : hidden === 'odd' ? n % 2 === 0 : false);
        const xs = [...css.matchAll(/\.celebrate__confetti span:nth-child\((\d+)\) \{\s*--x: ([\d.]+)%/g)]
            .filter(([, n]) => shown(Number(n)))
            .map(([, , x]) => Number(x));
        assert.ok(xs.length >= 8, `pieces shown: ${xs.length}`);
        assert.ok(Math.min(...xs) < 10 && Math.max(...xs) > 90, `from ${Math.min(...xs)}% to ${Math.max(...xs)}%`);
    });
});
