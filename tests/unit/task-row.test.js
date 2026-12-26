import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * REQ-108: on a wide screen a checklist task keeps its category, date, Edit and Delete on its own
 * line. Phones and touch-sized windows (up to 52rem) keep the stacked row with its large targets.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('checklist task rows (public/css/main.css)', () => {
    const wide = /@media \(min-width: 52\.0625rem\) \{((?:[^{}]+\{[^{}]*\})*)\s*\}/.exec(css)?.[1] ?? '';

    it('lays the row out on one line only above the touch width', () => {
        assert.match(wide, /\.item-card--task \.item-info \{[^}]*display: flex;[^}]*flex-wrap: wrap;/);
        assert.doesNotMatch(css.replace(wide, ''), /\.item-card--task/, 'nothing changes on a phone');
    });

    it('gives an open delete question the whole width', () => {
        assert.match(wide, /\.row-actions:has\(\.row-actions__delete\[open\]\) \{[^}]*flex: 1 1 100%;/);
    });
});
