import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// A missing </form> or </details> does not fail any route test: the browser silently nests what
// follows, so a later form posts to the wrong place (with two CSRF fields, refused as expired)
// and content after an unclosed <details> is hidden whenever it is folded (QA-007). This checks
// every template's source without a database.
const VIEWS = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src/views');
const CHECKED_TAGS = ['form', 'details'];
// Partials that open an element for the page to close with their partner partial.
const PAIRED_PARTIALS = [['partials/add-panel-start.ejs', 'partials/add-panel-end.ejs']];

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
 * A template's markup with EJS tags and HTML comments blanked out, so `<% if (x) { %>` or a
 * comment that mentions `<details>` is not read as markup.
 * @param {string} source
 * @returns {string}
 */
const markupOf = (source) => source.replace(/<%[\s\S]*?%>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ');

/**
 * How far each checked tag is left open at the end, and whether a form opens inside a form.
 * @param {string} markup
 * @returns {{open: Record<string, number>, nestedForm: boolean, closedTooSoon: string[]}}
 */
const balance = (markup) => {
    const open = Object.fromEntries(CHECKED_TAGS.map((tag) => [tag, 0]));
    const closedTooSoon = [];
    let nestedForm = false;
    for (const [, slash, tag] of markup.matchAll(/<(\/?)(form|details)\b/gi)) {
        const name = tag.toLowerCase();
        if (slash) {
            open[name] -= 1;
            if (open[name] < 0) closedTooSoon.push(name);
        } else {
            if (name === 'form' && open.form > 0) nestedForm = true;
            open[name] += 1;
        }
    }
    return { open, nestedForm, closedTooSoon };
};

describe('template markup', () => {
    it('every template closes the forms and folding sections it opens, and never nests a form', async () => {
        const files = await templates(VIEWS);
        const paired = new Set(PAIRED_PARTIALS.flat());
        const problems = [];
        for (const file of files) {
            const name = path.relative(VIEWS, file).split(path.sep).join('/');
            if (paired.has(name)) continue;
            const { open, nestedForm, closedTooSoon } = balance(markupOf(await readFile(file, 'utf8')));
            for (const tag of CHECKED_TAGS) {
                if (open[tag] !== 0) problems.push(`${name}: <${tag}> opened ${open[tag]} more time(s) than closed`);
            }
            if (nestedForm) problems.push(`${name}: a <form> inside another <form>`);
            for (const tag of closedTooSoon) problems.push(`${name}: </${tag}> without an opening tag`);
        }
        for (const [start, end] of PAIRED_PARTIALS) {
            const sources = await Promise.all([start, end].map((name) => readFile(path.join(VIEWS, name), 'utf8')));
            const { open } = balance(markupOf(sources.join('\n')));
            for (const tag of CHECKED_TAGS) {
                if (open[tag] !== 0) problems.push(`${start} + ${end}: <${tag}> not balanced`);
            }
        }
        assert.deepEqual(problems, []);
    });

    it('finds the QA-007 mistake: a form and a folding section left open', () => {
        const broken = '<details><form method="post"><button>Save</button>\n<details><form></form></details>';
        const result = balance(markupOf(broken));
        assert.equal(result.open.form, 1);
        assert.equal(result.open.details, 1);
        assert.equal(result.nestedForm, true);
    });

    it('ignores EJS code and comments that mention tags', () => {
        const source = '<%# a <details> here %><!-- <form> --><% if (x) { %><form></form><% } %>';
        const result = balance(markupOf(source));
        assert.deepEqual(result, { open: { form: 0, details: 0 }, nestedForm: false, closedTooSoon: [] });
    });

    it('every date and time field is a native input with a name, an id and a label, which the picker relies on (CLD-067)', async () => {
        // public/js/date-picker.js enhances the native fields in place (they stay the form fields
        // without JavaScript) and names its button and dialog after the field's label.
        const problems = [];
        let count = 0;
        for (const file of await templates(VIEWS)) {
            const name = path.relative(VIEWS, file).split(path.sep).join('/');
            const source = await readFile(file, 'utf8');
            for (const [field] of source.matchAll(/<input\b[^>]*\btype="(?:date|time|datetime-local)"[^>]*>/g)) {
                count += 1;
                const id = field.match(/\bid="([^"]+)"/)?.[1];
                if (/type="datetime-local"/.test(field)) problems.push(`${name}: datetime-local has no picker`);
                if (!/\bname="[^"]+"/.test(field)) problems.push(`${name}: a date or time field without a name`);
                if (!id) problems.push(`${name}: a date or time field without an id`);
                else if (!source.includes(`for="${id}"`)) problems.push(`${name}: #${id} has no <label for>`);
                if (/\breadonly\b/.test(field)) problems.push(`${name}: #${id} is read-only`);
            }
        }
        assert.ok(count >= 31, `found ${count} date and time fields`);
        assert.deepEqual(problems, []);
    });
});
