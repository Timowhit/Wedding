import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * The wedding switcher's options showed focus only by a background change of about 1.1:1, below
 * the 3:1 a focus indicator needs (QA-010). They must keep the shared focus ring.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('wedding switcher focus (public/css/main.css)', () => {
    it('options draw the shared focus ring and no rule removes it', () => {
        const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((match) =>
            match[1]
                .split(',')
                .map((part) => part.trim())
                .includes('.wedding-menu__option:focus-visible')
        );
        assert.ok(rules.length > 0);
        const body = rules.map((match) => match[2]).join(';');
        assert.match(body, /outline:\s*3px solid var\(--focus\)/);
        assert.doesNotMatch(body, /outline:\s*none/);
    });
});
