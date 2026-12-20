import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Trial and plan notices are for the screen: a printed schedule or guest list leaves them out (CLD-037).
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('printing (public/css/main.css)', () => {
    it('hides the page banners with the header and notices', () => {
        const block = /@media print \{\s*([^{]*)\{\s*display: none !important;/.exec(css);
        assert.ok(block, 'the print rule that hides the page chrome');
        const selectors = block[1].split(',').map((selector) => selector.trim());
        assert.ok(selectors.includes('.page-banners'), selectors.join(' '));
        assert.ok(selectors.includes('.site-header'));
    });
});
