import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * QA-025: on touch screens the folding sections ("Save as template") lost the triangle that says
 * they open, because the 44 px target rule made their summary a flex box; and an explanation or a
 * button right above a form touched the form's first label.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selectors, body]) => ({
    selectors: selectors.split(',').map((selector) => selector.trim()),
    body
}));

describe('folding sections and forms (public/css/main.css)', () => {
    for (const selector of ['.disclosure > summary', '.playlist__export summary']) {
        it(`leaves room to tap and wraps as text: ${selector}`, () => {
            const own = rules.filter(({ selectors }) => selectors.includes(selector));
            assert.ok(own.some(({ body }) => /min-height:\s*var\(--target\)/.test(body)));
            assert.ok(own.every(({ body }) => !/display:/.test(body)));
        });
    }

    for (const selector of ['.hint + .form-grid', '.notice + .form-grid', '.inline-form + .form-stack']) {
        it(`leaves a space at ${selector}`, () => {
            const rule = rules.find(({ selectors }) => selectors.includes(selector));
            assert.match(rule?.body ?? '', /margin-top:\s*var\(--space-4\)/);
        });
    }
});
