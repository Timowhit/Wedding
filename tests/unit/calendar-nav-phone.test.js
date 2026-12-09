import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * On a phone the calendar's month bar (Previous, the month, Next) ran past the screen's edge in
 * Spanish and French, and at 360 px in every language (QA-022). Under 30rem the month takes its
 * own line, so the bar can never be wider than the screen.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('calendar month bar on phones (public/css/main.css)', () => {
    it('wraps, with the month on its own line and no minimum width', () => {
        const media = css.split('@media (max-width: 30rem)').slice(1).join('\n');
        assert.match(media, /\.calendar-nav \{[^}]*flex-wrap:\s*wrap/);
        assert.match(media, /\.calendar-nav__month \{[^}]*flex-basis:\s*100%[^}]*min-width:\s*0/);
    });
});
