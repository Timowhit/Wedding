import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// QA-016 / REQ-111: one style for a form's main button and for sections that fold.
// The rules are written down in docs/architecture/frontend-and-accessibility.md.

const VIEWS = fileURLToPath(new URL('../../src/views/', import.meta.url));
const css = readFileSync(new URL('../../public/css/main.css', import.meta.url), 'utf8');

const views = readdirSync(VIEWS, { recursive: true })
    .filter((name) => name.endsWith('.ejs'))
    .map((name) => ({ name, source: readFileSync(path.join(VIEWS, name), 'utf8') }));

/** Forms whose main button is not primary on purpose, by the start of their action. */
const EXCEPTIONS = [
    '/invoices/<%= invoice.id %>/void' // takes an invoice back: not the page's main action
];

/** Summaries that open a menu, a badge or an action's small panel, so they show no chevron. */
const NOT_FOLDS = ['wedding-menu__current', 'nav-group__label', 'task-badge__summary', 'link-action'];

describe('buttons and folding sections look the same everywhere (REQ-111)', () => {
    test('a form that people fill in ends with a primary button', () => {
        const wrong = [];
        let checked = 0;
        for (const { name, source } of views) {
            for (const [form] of source.matchAll(/<form\b[\s\S]*?<\/form>/g)) {
                const fields = /<(?:select|textarea)\b|<input(?![^>]*type="hidden")/.test(form);
                const full = /<button type="submit"[^>]*class="btn btn-(?:secondary|ghost)"/;
                if (!fields || EXCEPTIONS.some((action) => form.includes(`action="${action}"`))) {
                    continue;
                }
                checked += 1;
                if (full.test(form) && !form.includes('btn-primary')) {
                    wrong.push(`${name}: ${form.match(/action="([^"]*)"/)?.[1]}`);
                }
            }
        }
        assert.ok(checked > 40, `only ${checked} forms were found`);
        assert.deepEqual(wrong, []);
    });

    test('every section that folds uses the shared chevron', () => {
        const chevron = css.match(/([^{}]*)\{\s*content: '';\s*display: inline-block;\s*flex: none;/);
        assert.ok(chevron, 'the shared chevron rule is in main.css');
        const selectors = chevron[1];
        const wrong = [];
        for (const { name, source } of views) {
            for (const match of source.matchAll(
                /<details\b(?:[^>]|(?<=%)>)*?class="([^"]*)"[\s\S]*?<summary(?:\s+class="([^"]*)")?/g
            )) {
                const classes = `${match[1]} ${match[2] ?? ''}`.split(/\s+/).filter(Boolean);
                if (classes.some((item) => NOT_FOLDS.includes(item))) {
                    continue;
                }
                const covered = classes.some((item) => new RegExp(`\\.${item}(?: > summary)?::before`).test(selectors));
                // A business month draws its chevron beside the month's name.
                if (!covered && !classes.includes('business__month')) {
                    wrong.push(`${name}: ${classes.join(' ')}`);
                }
            }
        }
        assert.deepEqual(wrong, []);
    });
});
