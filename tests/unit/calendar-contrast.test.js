import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * Days outside the month were muted text at 60 % opacity: 4.0:1 in dark mode, below the 4.5:1
 * text needs (QA-011). --text-muted on --bg is AA in every theme (themes.test.js), so the rule
 * must not fade it further.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('calendar days outside the month (public/css/main.css)', () => {
    it('use the muted text colour without opacity or filters', () => {
        const bodies = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
            .filter((match) => match[1].includes('.month-grid__day--outside'))
            .map((match) => match[2]);
        assert.ok(bodies.some((body) => /color:\s*var\(--text-muted\)/.test(body)));
        for (const body of bodies) assert.doesNotMatch(body, /opacity|filter/);
    });
});
