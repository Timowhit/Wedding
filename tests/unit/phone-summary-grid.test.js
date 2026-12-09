import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * On a phone the guest list started about 1,100 px down and the budget's five summary tiles
 * stacked one per row (QA-015). Under 40rem the summary tiles sit two to a row, an odd last one
 * takes the whole row, so there is no gap.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('summary tiles on phones (public/css/main.css)', () => {
    const media = css
        .split('@media (max-width: 40rem)')
        .slice(1)
        .find((block) => /^\s*\{\s*\.stats-grid--compact,/.test(block));

    it('puts the guest, planner and budget summary tiles two to a row', () => {
        assert.ok(media, 'a 40rem rule for the summary tiles');
        assert.match(
            media,
            /\.stats-grid--compact,\s*\.budget-summary \{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/
        );
    });

    it('lets an odd last tile span the row', () => {
        assert.match(media, /:last-child:nth-child\(odd\)[^{]*\{[^}]*grid-column:\s*1 \/ -1/);
    });
});
