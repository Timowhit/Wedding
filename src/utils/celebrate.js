/** Checklist milestones worth a bigger celebration, in percent. */
const MILESTONES = Object.freeze([25, 50, 75, 100]);

/** A tick this soon after the previous one counts as part of a streak of quick completions. */
const STREAK_WINDOW_MS = 8000;

/** Confetti stacks up to this many bursts; more would only cost frames on a phone. */
const MAX_STREAK = 5;

/** How long a success notice stays before fading; public/js/app.js uses the same default. */
const FLASH_VISIBLE_MS = 4000;

/** Each quick tick takes this much off the notice's time, so it clears for the next press. */
const FLASH_STEP_MS = 1000;

/** The notice never leaves faster than this, so it can still be read. */
const FLASH_MIN_MS = 1000;

/**
 * What to celebrate after a task is ticked off: the new totals, the rounded percentage (as the
 * badge shows it) and the highest milestone that this one task crossed (null when none).
 * @param {{done: number, total: number}} progress - After the task was marked done.
 * @returns {{done: number, total: number, pct: number, milestone: number|null}}
 */
const celebrationFor = ({ done, total }) => {
    const percent = (count) => (total === 0 ? 0 : Math.round((count / total) * 100));
    const pct = percent(done);
    const before = percent(done - 1);
    const crossed = MILESTONES.filter((mark) => before < mark && pct >= mark);
    return { done, total, pct, milestone: crossed.at(-1) ?? null };
};

/**
 * The streak after a task is ticked off: it grows while ticks in one wedding come within
 * STREAK_WINDOW_MS of each other (up to MAX_STREAK) and starts again at 1 otherwise.
 * @param {{weddingId: string, at: number, count: number}|null|undefined} previous - The last tick's streak.
 * @param {{weddingId: string, now: number}} tick - This tick's wedding and time (epoch milliseconds).
 * @returns {{weddingId: string, at: number, count: number}}
 */
const nextStreak = (previous, { weddingId, now }) => {
    const elapsed = previous ? now - previous.at : Infinity;
    const quick = previous?.weddingId === weddingId && elapsed >= 0 && elapsed <= STREAK_WINDOW_MS;
    const count = quick ? Math.min(previous.count + 1, MAX_STREAK) : 1;
    return { weddingId, at: now, count };
};

/**
 * How long the celebration's notice stays on screen: shorter with every quick tick, so the
 * notice is out of the way when the person reaches for the next task.
 * @param {number} streak - From nextStreak (1 for a single tick).
 * @returns {number} Milliseconds.
 */
const flashDurationFor = (streak) =>
    Math.max(FLASH_MIN_MS, FLASH_VISIBLE_MS - (Math.max(streak, 1) - 1) * FLASH_STEP_MS);

/**
 * Takes the saved celebration for the page being rendered, so it shows exactly once and only
 * where it belongs: a page the person opened (not the offline worker saving pages in the
 * background, which marks its requests with X-FP-Background) in the wedding where the task was
 * ticked. It comes with the number of confetti bursts to stack (the streak, 1 to MAX_STREAK)
 * and how long its notice stays (flashMs).
 * @param {import('express').Request} req
 * @param {string|undefined} weddingId - The wedding of the page being rendered.
 * @returns {{done: number, total: number, pct: number, milestone: number|null, bursts: number, flashMs: number}|null}
 */
const takeCelebration = (req, weddingId) => {
    const celebration = req.session?.celebrate ?? null;
    if (!celebration || celebration.weddingId !== weddingId || req.get('x-fp-background')) return null;
    delete req.session.celebrate;
    // A celebration saved before streaks existed has none: one burst.
    const bursts = Math.min(Math.max(Number(celebration.streak) || 1, 1), MAX_STREAK);
    return { ...celebration, bursts, flashMs: flashDurationFor(bursts) };
};

export { MAX_STREAK, MILESTONES, STREAK_WINDOW_MS, celebrationFor, flashDurationFor, nextStreak, takeCelebration };
