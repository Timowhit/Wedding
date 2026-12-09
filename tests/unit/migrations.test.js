import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { shippedMigrationChanges } from '../../scripts/check-migrations.js';

const MIGRATIONS = new URL('../../src/db/migrations/', import.meta.url);
// NNN_name.sql; 000_Merged_1-6.sql (a repair file) predates the lower-case convention.
const NAME = /^(\d{3})_[A-Za-z0-9_-]+\.sql$/;
// Numbers two shipped migrations already share, from pull requests merged on the same day
// (052: agencies in #98, decision task templates in #99). A shipped file can never be renamed, and
// these two touch different tables, so applying them in file-name order is safe. Never add to this
// list for an unshipped migration: renumber that one instead.
const SHIPPED_SHARED_NUMBERS = Object.freeze(['052']);

describe('migrations', () => {
    it('are named NNN_name.sql with a unique number each, so they apply in one order', async () => {
        const files = (await readdir(MIGRATIONS)).filter((file) => !file.startsWith('.'));
        const badNames = files.filter((file) => !NAME.test(file));
        assert.deepEqual(badNames, [], 'every file in src/db/migrations is NNN_name.sql');
        const numbers = files.map((file) => file.slice(0, 3));
        const repeated = numbers.filter((n, i) => numbers.indexOf(n) !== i && !SHIPPED_SHARED_NUMBERS.includes(n));
        assert.deepEqual(repeated, [], 'two migrations share a number: renumber the newer, unshipped one');
    });

    it('the shipped-migration check refuses edits, deletions and renames, and allows additions', () => {
        const diff = [
            'A\tsrc/db/migrations/042_new.sql',
            'M\tsrc/db/migrations/001_initial.sql',
            'D\tsrc/db/migrations/002_weddings_oauth.sql',
            'R097\tsrc/db/migrations/003_a.sql\tsrc/db/migrations/003_b.sql',
            'M\tsrc/models/db.js',
            ''
        ].join('\n');
        assert.deepEqual(shippedMigrationChanges(diff), [
            'src/db/migrations/001_initial.sql was edited',
            'src/db/migrations/002_weddings_oauth.sql was deleted',
            'src/db/migrations/003_a.sql was renamed to src/db/migrations/003_b.sql'
        ]);
        assert.deepEqual(shippedMigrationChanges('A\tsrc/db/migrations/042_new.sql\n'), []);
        assert.deepEqual(shippedMigrationChanges(''), []);
    });
});
