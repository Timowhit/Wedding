import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formToken, isFormToken } from '../../src/utils/form-token.js';

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 20, 12);

describe('signed form tokens (CLD-026)', () => {
    it('accepts its own token for the same purpose within the age limit', () => {
        const token = formToken('inquiry-embed:abc', NOW);
        assert.equal(isFormToken('inquiry-embed:abc', token, 6 * HOUR, NOW + HOUR), true);
    });

    it('refuses another purpose, an old or future token, and tampered or malformed ones', () => {
        const token = formToken('inquiry-embed:abc', NOW);
        assert.equal(isFormToken('inquiry-embed:xyz', token, 6 * HOUR, NOW), false);
        assert.equal(isFormToken('inquiry-embed:abc', token, 6 * HOUR, NOW + 7 * HOUR), false);
        assert.equal(isFormToken('inquiry-embed:abc', token, 6 * HOUR, NOW - 1), false);
        const [issued, signature] = token.split('.');
        assert.equal(
            isFormToken('inquiry-embed:abc', `${Number(issued) + 1}.${signature}`, 6 * HOUR, NOW + HOUR),
            false
        );
        for (const bad of [
            undefined,
            null,
            '',
            'abc',
            `${issued}.`,
            `${issued}.${signature}.x`,
            `x.${signature}`,
            42
        ]) {
            assert.equal(isFormToken('inquiry-embed:abc', bad, 6 * HOUR, NOW), false, String(bad));
        }
    });
});
