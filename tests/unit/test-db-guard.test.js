import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { assertDisposableTestDb, unsafeTestDbReason } from '../helpers/test-db.js';

describe('integration-test database guard', () => {
    it('accepts databases named like a test database', () => {
        assert.equal(unsafeTestDbReason('postgresql://postgres@localhost:5432/forever_planner_test'), null);
        assert.equal(unsafeTestDbReason('postgresql://u:p@db.internal/Test_DB?sslmode=disable'), null);
    });

    it('refuses a database whose name does not say it is disposable', () => {
        assert.match(unsafeTestDbReason('postgresql://u:p@host/forever_planner'), /does not look disposable/);
        assert.throws(() => assertDisposableTestDb('postgresql://u:p@host/wedding', {}), /Refusing to run/);
    });

    it('accepts any name only when TEST_DB_DISPOSABLE=true', () => {
        assert.equal(
            unsafeTestDbReason('postgresql://u:p@host/scratch', { TEST_DB_DISPOSABLE: 'true' }),
            null
        );
        assert.notEqual(unsafeTestDbReason('postgresql://u:p@host/scratch', { TEST_DB_DISPOSABLE: '1' }), null);
    });

    it('always refuses the app database itself', () => {
        const url = 'postgresql://u:p@host/forever_planner_test';
        assert.match(unsafeTestDbReason(url, { DB_URL: url }), /same as DB_URL/);
        assert.match(unsafeTestDbReason(url, { DB_URL: url, TEST_DB_DISPOSABLE: 'true' }), /same as DB_URL/);
    });

    it('refuses missing, malformed and nameless URLs', () => {
        assert.match(unsafeTestDbReason(undefined), /not set/);
        assert.match(unsafeTestDbReason('not a url'), /not a valid/);
        assert.match(unsafeTestDbReason('postgresql://u:p@host/'), /names no database/);
    });
});
