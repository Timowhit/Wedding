import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_ICONS } from '../../src/utils/nav-icons.js';

// REQ-112: the dashboard's counts and the messages on empty lists use the menu's line icons.

const VIEWS = fileURLToPath(new URL('../../src/views/', import.meta.url));
const views = readdirSync(VIEWS, { recursive: true })
    .filter((name) => name.endsWith('.ejs'))
    .map((name) => ({ name, source: readFileSync(path.join(VIEWS, name), 'utf8') }));

describe('line icons (REQ-112)', () => {
    test('counts and empty messages have no emoji', () => {
        const wrong = [];
        let checked = 0;
        for (const { name, source } of views) {
            for (const line of source.split('\n')) {
                if (!/class="(?:empty-state|stat-icon)"/.test(line)) continue;
                checked += 1;
                if (/\p{Extended_Pictographic}/u.test(line)) wrong.push(`${name}: ${line.trim()}`);
            }
        }
        assert.ok(checked > 25, `only ${checked} lines were found`);
        assert.deepEqual(wrong, []);
    });

    test('every icon a view names is in the library', () => {
        // An unknown name would quietly show the default star.
        const names = views.flatMap(({ source }) =>
            [...source.matchAll(/navIcon\('([^']+)'\)/g)].map(([, icon]) => icon)
        );
        assert.ok(names.length >= 25);
        assert.deepEqual(
            names.filter((icon) => !Object.hasOwn(NAV_ICONS, icon)),
            []
        );
    });
});
