import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PALETTES, RETIRED_PALETTES, THEME_MODES } from '../../src/constants.js';
import { PALETTE_TOKENS, contrastRatio, foldPalette, renderThemesCss, resolveTheme } from '../../src/themes.js';

const TEXT_AA = 4.5;
const NON_TEXT_AA = 3;

describe('colour themes', () => {
    it('defines every palette in both modes', () => {
        assert.deepEqual(Object.keys(PALETTE_TOKENS).sort(), [...PALETTES].sort());
        for (const palette of PALETTES) {
            assert.ok(PALETTE_TOKENS[palette].light && PALETTE_TOKENS[palette].dark, palette);
        }
    });

    it('every palette passes AA in both modes', () => {
        const textPairs = [
            ['text', 'bg'],
            ['text', 'surface'],
            ['text-muted', 'bg'],
            ['text-muted', 'surface'],
            ['text-muted', 'surface-2'],
            ['primary', 'surface'],
            ['primary', 'bg'],
            ['primary-hover', 'primary-soft'],
            ['on-primary', 'primary'],
            ['on-primary', 'secondary'],
            ['danger', 'surface'],
            ['danger', 'danger-soft'],
            ['success', 'success-soft']
        ];
        for (const palette of PALETTES) {
            for (const mode of ['light', 'dark']) {
                const tokens = PALETTE_TOKENS[palette][mode];
                for (const [fg, bg] of textPairs) {
                    const ratio = contrastRatio(tokens[fg], tokens[bg]);
                    assert.ok(ratio >= TEXT_AA, `${palette}/${mode}: ${fg} on ${bg} is ${ratio.toFixed(2)}`);
                }
                for (const bg of ['surface', 'bg']) {
                    const ratio = contrastRatio(tokens['field-border'], tokens[bg]);
                    assert.ok(ratio >= NON_TEXT_AA, `${palette}/${mode}: field-border on ${bg} is ${ratio.toFixed(2)}`);
                }
            }
        }
    });

    it('offers exactly three palettes, each with its own primary colour', () => {
        assert.equal(PALETTES.length, 3);
        for (const mode of ['light', 'dark']) {
            const primaries = PALETTES.map((palette) => PALETTE_TOKENS[palette][mode].primary);
            assert.equal(new Set(primaries).size, PALETTES.length, mode);
        }
    });

    it('folds retired palettes onto a current one, for the person and for a planner brand', () => {
        for (const [retired, successor] of Object.entries(RETIRED_PALETTES)) {
            assert.ok(!PALETTES.includes(retired), `${retired} is no longer offered`);
            assert.ok(PALETTES.includes(successor), `${retired} folds to a current palette`);
            assert.equal(foldPalette(retired), successor);
        }
        assert.deepEqual(resolveTheme({ user: { themePalette: 'slate', themeMode: 'dark' } }), {
            palette: 'navy',
            mode: 'dark'
        });
        assert.deepEqual(
            resolveTheme({
                user: { themePalette: 'sage', themeMode: 'auto' },
                wedding: { planner_managed: true, owner_brand_palette: 'champagne' }
            }),
            { palette: 'rose', mode: 'auto' }
        );
        for (const value of [null, undefined, '', 'neon', 'custom', 'toString', '__proto__']) {
            assert.equal(foldPalette(value), null, String(value));
        }
    });

    it('themes.css is up to date with src/themes.js (run npm run build:themes)', async () => {
        const css = await readFile(new URL('../../public/css/themes.css', import.meta.url), 'utf8');
        assert.equal(css, renderThemesCss());
    });

    it('resolveTheme prefers the planner brand palette and falls back safely', () => {
        const user = { themePalette: 'sage', themeMode: 'dark' };
        assert.deepEqual(resolveTheme({ user, wedding: null }), { palette: 'sage', mode: 'dark' });
        assert.deepEqual(
            resolveTheme({ user, wedding: { planner_managed: true, owner_brand_palette: 'navy' } }),
            { palette: 'navy', mode: 'dark' },
            'the brand palette wins; the mode stays personal'
        );
        assert.deepEqual(
            resolveTheme({ user, wedding: { planner_managed: false, owner_brand_palette: 'navy' } }),
            { palette: 'sage', mode: 'dark' },
            "a couple's own wedding ignores any brand"
        );
        assert.deepEqual(resolveTheme({ user, wedding: { planner_managed: true, owner_brand_palette: null } }), {
            palette: 'sage',
            mode: 'dark'
        });
        assert.deepEqual(resolveTheme({ user: { themePalette: 'neon', themeMode: 'sepia' } }), {
            palette: 'rose',
            mode: 'auto'
        });
        assert.deepEqual(resolveTheme({ user: null }), { palette: 'rose', mode: 'auto' });
        assert.ok(THEME_MODES.includes(resolveTheme({}).mode));
    });

    it('text never uses a colour that is only checked at 3:1 (accent) or an unchecked pair', async () => {
        const css = await readFile(new URL('../../public/css/main.css', import.meta.url), 'utf8');
        assert.doesNotMatch(
            css,
            /(^|[^-])color:\s*var\(--accent\)/m,
            'accent is a 3:1 colour: use it for borders and marks only'
        );
        const avatar = css.match(/\.avatar \{[^}]*\}/)[0];
        assert.match(avatar, /color: var\(--primary-hover\)/, 'avatar text on primary-soft uses the checked pair');
    });
});
