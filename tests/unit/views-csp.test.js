import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The CSP (src/app.js) allows only this site's own scripts and styles. Integration tests check
// the pages they render; this checks every template without a database, including pages and
// partials that no test happens to render.
const VIEWS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/views');
const RULES = [
    { pattern: /\sstyle\s*=/i, message: 'style="" attribute (put styles in public/css/main.css)' },
    { pattern: /\son[a-z]+\s*=/i, message: 'inline event handler (put behaviour in public/js/app.js)' },
    { pattern: /<script(?![^>]*\ssrc=)[^>]*>/i, message: 'inline <script> (load a file from public/js with asset())' },
    { pattern: /<style[\s>]/i, message: '<style> block (put styles in public/css/main.css)' },
    { pattern: /(href|src|action)\s*=\s*["']\s*javascript:/i, message: 'javascript: URL' }
];

const templates = async (dir) => {
    const entries = await readdir(dir, { withFileTypes: true });
    const nested = await Promise.all(
        entries.map((entry) => {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) return templates(full);
            return entry.name.endsWith('.ejs') ? [full] : [];
        })
    );
    return nested.flat();
};

/**
 * CSP problems in one template's source, with EJS tags blanked out first, so code such as
 * `<% if (x) { %>` is not read as markup.
 * @param {string} source
 * @returns {string[]}
 */
const cspProblems = (source) => {
    const markup = source.replace(/<%[\s\S]*?%>/g, ' ');
    return RULES.filter((rule) => rule.pattern.test(markup)).map((rule) => rule.message);
};

describe('templates and the Content-Security-Policy', () => {
    it('no template uses inline scripts, styles, event handlers or javascript: URLs', async () => {
        const files = await templates(VIEWS);
        assert.ok(files.length > 50, 'found the templates');
        const found = [];
        for (const file of files) {
            for (const problem of cspProblems(await readFile(file, 'utf8'))) {
                found.push(`${path.relative(VIEWS, file)}: ${problem}`);
            }
        }
        assert.deepEqual(found, []);
    });

    it('the check catches each kind of violation and ignores EJS code and external scripts', () => {
        assert.deepEqual(cspProblems('<div style="color:red">'), [RULES[0].message]);
        assert.deepEqual(cspProblems('<button onclick="go()">'), [RULES[1].message]);
        assert.deepEqual(cspProblems('<script>alert(1)</script>'), [RULES[2].message]);
        assert.deepEqual(cspProblems('<style>p{}</style>'), [RULES[3].message]);
        assert.deepEqual(cspProblems('<a href="javascript:void(0)">'), [RULES[4].message]);
        assert.deepEqual(cspProblems(`<script src="<%= asset('/js/app.js') %>" defer></script>`), []);
        assert.deepEqual(cspProblems('<% if (a.onload = 1) { %><p data-style="x"><% } %>'), []);
    });
});
