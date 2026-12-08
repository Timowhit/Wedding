import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatSummary, unsafeVerifyDbReason } from '../../src/db/restore-check.js';

describe('verify-restore target guard', () => {
    it('accepts a database named as a restore or test copy', () => {
        assert.equal(unsafeVerifyDbReason('postgresql://u:p@host:5432/forever_planner_restore_2026_12'), null);
        assert.equal(unsafeVerifyDbReason('postgresql://u:p@host/Restore'), null);
        assert.equal(unsafeVerifyDbReason('postgresql://u:p@host/forever_planner_test'), null);
    });

    it('refuses any other name unless --production was passed', () => {
        assert.match(unsafeVerifyDbReason('postgresql://u:p@host/forever_planner'), /Pass --production/);
        assert.equal(unsafeVerifyDbReason('postgresql://u:p@host/forever_planner', { production: true }), null);
    });

    it('refuses missing, malformed and nameless URLs, even with --production', () => {
        assert.match(unsafeVerifyDbReason(undefined, { production: true }), /not set/);
        assert.match(unsafeVerifyDbReason('not a url', { production: true }), /not a valid/);
        assert.match(unsafeVerifyDbReason('postgresql://u:p@host/', { production: true }), /names no database/);
    });

    it('never puts the password in its message', () => {
        assert.doesNotMatch(unsafeVerifyDbReason('postgresql://u:s3cret@host/live'), /s3cret/);
    });
});

describe('verify-restore report', () => {
    it('lists each table, the total and the last migration', () => {
        const text = formatSummary({
            tables: [
                { name: 'guests', rows: 120 },
                { name: 'weddings', rows: 3 }
            ],
            lastMigration: { filename: '047_drop_sidebar_collapsed.sql', appliedAt: new Date('2026-12-08T10:00:00Z') }
        });
        assert.match(text, /^guests\s+120$/m);
        assert.match(text, /^weddings\s+3$/m);
        assert.match(text, /^TOTAL\s+123$/m);
        assert.match(text, /047_drop_sidebar_collapsed\.sql \(applied 2026-12-08T10:00:00\.000Z\)/);
    });

    it('says so when no migration was recorded', () => {
        assert.match(formatSummary({ tables: [], lastMigration: null }), /TOTAL\s+0\nLast migration: none/);
    });
});
