import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * On touch screens and narrow windows, small links and controls get the 44 px --target height.
 * The footer's legal links were 22 px tall on phones (QA-018).
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('touch targets (public/css/main.css)', () => {
    it('the footer links get the touch target height', () => {
        const media = css.split('@media (pointer: coarse), (max-width: 52rem) {')[1];
        assert.ok(media, 'touch target block');
        const rule = /([^{}]+)\{\s*min-height:\s*var\(--target\);\s*\}/.exec(media);
        assert.ok(rule);
        assert.ok(
            rule[1]
                .split(',')
                .map((part) => part.trim())
                .includes('.footer-links a')
        );
    });
});
