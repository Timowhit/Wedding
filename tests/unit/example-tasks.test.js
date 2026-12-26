import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exampleTasks } from '../../src/utils/example-tasks.js';

const t = (key) => key;
const dates = (weddingIso, today) => exampleTasks(t, weddingIso, today).map((task) => task.dueDate);

describe('exampleTasks (REQ-100)', () => {
    it('dates the tasks a fortnight apart, back from the wedding', () => {
        const due = dates('2027-08-14', '2026-12-26');
        assert.equal(due.length, 10);
        assert.equal(due[0], '2027-03-07');
        assert.equal(due[1], '2027-03-21');
        assert.equal(due.at(-1), '2027-07-11');
    });

    it('squeezes the same order into a short engagement, never overdue or after the day', () => {
        for (const wedding of ['2027-01-25', '2026-12-27', '2026-12-26']) {
            const due = dates(wedding, '2026-12-26');
            assert.deepEqual(due, [...due].sort(), wedding);
            assert.ok(
                due.every((day) => day >= '2026-12-26' && day <= wedding),
                wedding
            );
        }
        assert.equal(new Set(dates('2027-02-24', '2026-12-26')).size, 10, 'two months still gives ten days');
    });

    it('gives no dates without a wedding date or once it is over', () => {
        for (const wedding of [null, '2026-12-25'])
            assert.ok(dates(wedding, '2026-12-26').every((day) => day === null));
    });
});
