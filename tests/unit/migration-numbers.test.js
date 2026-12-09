import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addedMigrations, migrationNumber, numberProblems } from '../../scripts/check-migration-numbers.js';

const BASE_FILES = ['001_initial.sql', '052_agencies.sql', '052_decision_task_templates.sql', '057_monthly_hours.sql'];

describe('migration number check (CLD-076)', () => {
    it('reads the number from a migration path or name, and nothing from other files', () => {
        assert.equal(migrationNumber('src/db/migrations/058_menu.sql'), '058');
        assert.equal(migrationNumber('058_menu.sql'), '058');
        assert.equal(migrationNumber('000_Merged_1-6.sql'), '000');
        assert.equal(migrationNumber('src/db/migrations/README.md'), null);
        assert.equal(migrationNumber('58_menu.sql'), null);
        assert.equal(migrationNumber('058_menu.sql.bak'), null);
    });

    it('lists only migrations a diff adds', () => {
        const diff = [
            'A\tsrc/db/migrations/058_menu.sql',
            'M\tsrc/db/migrations/001_initial.sql',
            'A\tsrc/models/menu.js',
            'A\tsrc/db/migrations/notes.txt',
            'A\tsrc/db/migrations/059_more.sql',
            ''
        ].join('\n');
        assert.deepEqual(addedMigrations(diff), ['058_menu.sql', '059_more.sql']);
        assert.deepEqual(addedMigrations(''), []);
    });

    it('passes a number above the base branch and unused by other open pull requests', () => {
        const openPulls = [{ number: 118, files: ['059_other.sql'] }];
        assert.deepEqual(
            numberProblems({
                added: ['058_menu.sql'],
                baseFiles: BASE_FILES,
                base: 'main',
                openPulls,
                pullNumber: 120
            }),
            []
        );
    });

    it('refuses a number already on the base branch, naming the file there', () => {
        assert.deepEqual(
            numberProblems({ added: ['057_clash.sql'], baseFiles: BASE_FILES, base: 'main', pullNumber: 120 }),
            ['057_clash.sql in PR #120 uses number 057, already used on main by 057_monthly_hours.sql']
        );
    });

    it('refuses a free number below the base branch highest, since it would run out of order', () => {
        assert.deepEqual(numberProblems({ added: ['053_late.sql'], baseFiles: BASE_FILES, base: 'main' }), [
            "053_late.sql in this branch uses number 053, lower than main's highest (057): it would run out of order"
        ]);
    });

    it('refuses a number another open pull request adds, naming both pull requests', () => {
        const openPulls = [
            { number: 118, files: ['058_other.sql'] },
            { number: 120, files: ['058_menu.sql'] }
        ];
        assert.deepEqual(
            numberProblems({
                added: ['058_menu.sql'],
                baseFiles: BASE_FILES,
                base: 'main',
                openPulls,
                pullNumber: 120
            }),
            ['058_menu.sql in PR #120 uses number 058, also added by 058_other.sql in PR #118']
        );
    });

    it('reports every problem when several migrations clash', () => {
        const problems = numberProblems({
            added: ['052_again.sql', '058_menu.sql'],
            baseFiles: BASE_FILES,
            base: 'main',
            openPulls: [{ number: 118, files: ['058_other.sql'] }],
            pullNumber: 120
        });
        assert.equal(problems.length, 2);
        assert.match(problems[0], /052_agencies\.sql, 052_decision_task_templates\.sql/);
        assert.match(problems[1], /PR #120.*PR #118/);
    });

    it('treats an empty base branch as having no highest number', () => {
        assert.deepEqual(numberProblems({ added: ['001_initial.sql'], baseFiles: [], base: 'main' }), []);
    });
});
