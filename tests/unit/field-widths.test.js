import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * Form fields must stay inside their card on a phone. Date, time and file fields size
 * themselves from their own parts (the browser's calendar button, the file name), so
 * width: 100% alone is not enough: on iPhone a date field ran past the card's edge (CLD-080)
 * and the file field made /files scroll sideways (QA-008, CLD-062). Chromium in the test
 * suite does not draw fields the way iOS WebKit does, so this checks the stylesheet's contract.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

/**
 * The declarations for a selector, from the rules whose selector list names it exactly
 * (a rule for a descendant or compound selector does not count).
 * @param {string} selector
 * @returns {Map<string, string>} property → last value
 */
const declarationsFor = (selector) => {
    const found = new Map();
    for (const match of css.matchAll(/(?:^|(?<=\}))\s*([^{}@]+)\{([^{}]*)\}/g)) {
        const selectors = match[1].split(',').map((part) => part.trim());
        if (!selectors.includes(selector)) continue;
        for (const declaration of match[2].split(';')) {
            const [property, ...value] = declaration.split(':');
            if (property.trim()) found.set(property.trim(), value.join(':').trim());
        }
    }
    return found;
};

describe('form fields fit their card on a phone (public/css/main.css)', () => {
    for (const type of ['date', 'time', 'file']) {
        it(`${type} fields fill the card and may shrink below their own content`, () => {
            const rules = declarationsFor(`input[type='${type}']`);
            assert.equal(rules.get('width'), '100%', `input[type='${type}'] needs width: 100%`);
            assert.equal(rules.get('max-width'), '100%', `input[type='${type}'] needs max-width: 100%`);
            assert.equal(rules.get('min-width'), '0', `input[type='${type}'] needs min-width: 0`);
        });
    }

    for (const type of ['date', 'time']) {
        it(`${type} fields drop WebKit's own appearance, which ignores the width on iPhone`, () => {
            const rules = declarationsFor(`input[type='${type}']`);
            assert.equal(rules.get('appearance'), 'none');
            assert.equal(rules.get('-webkit-appearance'), 'none');
        });

        it(`${type} values line up with other fields instead of being centred by WebKit`, () => {
            const rules = declarationsFor(`input[type='${type}']::-webkit-date-and-time-value`);
            assert.equal(rules.get('text-align'), 'start');
        });
    }

    it('the picker field keeps the shared width rules under its button padding', () => {
        const picker = declarationsFor('.picker .picker__input');
        assert.ok(picker.has('padding-right'), 'the picker leaves room for its calendar button');
        assert.ok(!picker.has('width') && !picker.has('min-width'), 'the picker field keeps the shared width rules');
    });
});
