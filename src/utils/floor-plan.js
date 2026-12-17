/**
 * Sizes for drawing a venue room's floor plan (layout.ejs and its printable version), kept apart
 * so tests can check them for small rooms and large venues without a browser.
 */

// Labels are about a sixtieth of the room's longest side, but never larger than a small table.
const LABEL_SHARE = 60;
const LABEL_MAX = Object.freeze({ ft: 1.6, m: 0.5 });

// The smallest a label should be on screen, in CSS pixels, before the plan scrolls sideways
// rather than shrink further (a 200 ft hall fitted into a phone made labels 3 px tall).
const MIN_LABEL_PX = 9;
const REM_PX = 16;
// A plan that needs no more than this fits its card on a tablet or computer and is drawn as
// before: to the card's width, at most three quarters of the screen tall.
const FITS_REM = 40;
// Minimum plan widths for larger venues, in rem; each has a .floor-plan-scroll--min-<n> rule in
// main.css. The largest keeps a 500 ft hall to a few screens of scrolling.
const PLAN_MIN_WIDTHS_REM = Object.freeze([60, 80, 120, 160]);

/**
 * A plan's label size, in the room's own unit.
 * @param {{width: number|string, depth: number|string, unit: string}} room
 * @returns {number}
 */
const labelSize = (room) =>
    Math.min(Math.max(Number(room.width), Number(room.depth)) / LABEL_SHARE, LABEL_MAX[room.unit] ?? LABEL_MAX.ft);

/**
 * How wide a large venue's plan must be drawn, at least, for its labels to stay readable: one of
 * PLAN_MIN_WIDTHS_REM (the next one up, or the largest), so the page can say it with a class.
 * @param {{width: number|string, depth: number|string, unit: string}} room
 * @returns {number} Rem, or 0 when the plan fits its card as it is.
 */
const planMinWidthRem = (room) => {
    const needed = (MIN_LABEL_PX * Number(room.width)) / labelSize(room) / REM_PX;
    if (needed <= FITS_REM) return 0;
    return PLAN_MIN_WIDTHS_REM.find((rem) => rem >= needed) ?? PLAN_MIN_WIDTHS_REM.at(-1);
};

export { labelSize, planMinWidthRem, PLAN_MIN_WIDTHS_REM };
