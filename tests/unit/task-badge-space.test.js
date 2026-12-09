import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/*
 * The task progress badge hangs at the top right of the page, over the page title's line. On a
 * phone a long title ran under it (QA-012), so narrow screens keep the title clear of it.
 */
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8').replace(
    /\/\*[\s\S]*?\*\//g,
    ''
);

describe('task badge and page titles (public/css/main.css)', () => {
    it('narrow screens reserve room on both sides of the title while the badge shows', () => {
        const block =
            /@media \(max-width: 52rem\) \{\s*\.page-top:has\(\.task-badge-dock\) ~ main \.page-header h1 \{([^}]*)\}/.exec(
                css
            );
        assert.ok(block, 'rule for page titles beside the badge');
        assert.match(block[1], /padding-inline:\s*3rem/);
    });
});
