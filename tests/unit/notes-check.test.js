import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { findProblems, parseActions, parseHeadings } from '../../scripts/check-notes.js';

const line = (box, id, status, rest = '') =>
    `- [${box}] **${id}** — Something. | Owner: Claude | Status: ${status} | Priority: Unprioritized | Refs: ${rest}`;
const check = (actions, archive = '', findings = '') => findProblems({ actions, archive, findings });

describe('records check (CLD-077)', () => {
    it('reads task lines with their tick, status and the other IDs they name', () => {
        const [task] = parseActions(
            `# Actions\n\n${line('x', 'ENG-010', 'Not Started', 'CLD-075, QA-003 and ENG-010')}`
        );
        assert.deepEqual(task, {
            id: 'ENG-010',
            line: 3,
            ticked: true,
            status: 'Not Started',
            refs: ['CLD-075', 'QA-003']
        });
        assert.deepEqual(parseActions('- [ ] plain text, no ID\n  - [x] **CLD-1** an indented sub-item'), []);
    });

    it('agreeing records give no warnings', () => {
        const archive = '#### CLD-075: Dependabot\n\n- done';
        assert.deepEqual(check(`${line(' ', 'CLD-077', 'Not Started', 'after CLD-075')}`, archive), []);
    });

    it('a tick that contradicts its Status, and a ticked task left open', () => {
        const problems = check(
            [
                line('x', 'ENG-010', 'Not Started'),
                line('x', 'ENG-004', 'Deferred (optional)'),
                line('X', 'ENG-003', 'Ongoing')
            ].join('\n')
        );
        assert.deepEqual(problems, [
            'notes/actions.md:1 ENG-010: ticked, but its Status says "Not Started"',
            'notes/actions.md:2 ENG-004: ticked, but its Status says "Deferred"',
            'notes/actions.md:3 ENG-003: ticked and still in actions.md; move it to the archive in a reviewed pull request'
        ]);
    });

    it('an ID used twice, open and archived, or archived twice', () => {
        const actions = [
            line(' ', 'CLD-001', 'Not Started'),
            line(' ', 'CLD-001', 'In Progress'),
            line(' ', 'CLD-002', 'In Progress')
        ].join('\n');
        const archive = '#### CLD-002 and CLD-003: Two at once\n\n#### CLD-003: Again';
        assert.deepEqual(check(actions, archive), [
            'notes/actions.md:2 CLD-001: ID already used on line 1',
            'notes/actions.md:3 CLD-002: also archived (notes/archive.notes.md:1)',
            'notes/archive.notes.md:1 CLD-003: archived more than once (lines 1, 3)'
        ]);
    });

    it('a part archived does not close the task, nor count as archiving it twice', () => {
        const archive =
            '#### REQ-005 (part): Emergency info\n\n#### REQ-005 (part): Checklists\n\n#### CLD-019 and the email part of CLD-026: Emails';
        const { defined, closed } = parseHeadings(archive);
        assert.ok(defined.has('REQ-005') && defined.has('CLD-026'));
        assert.deepEqual([...closed.keys()], []);
        assert.deepEqual(
            check([line(' ', 'REQ-005', 'In Progress'), line(' ', 'CLD-026', 'In Progress')].join('\n'), archive),
            []
        );
    });

    it('only the heading before its colon names what it archives', () => {
        assert.deepEqual([...parseHeadings('#### CLD-050: Links, after CLD-012 was done').closed.keys()], ['CLD-050']);
    });

    it('an ID that nothing defines; findings and archive entries count as defined', () => {
        const problems = check(
            line(' ', 'CLD-077', 'Not Started', 'CLD-075, QA-016, CLD-999'),
            '#### CLD-075: x',
            '### QA-016: Buttons'
        );
        assert.deepEqual(problems, [
            'notes/actions.md:1 CLD-077: names CLD-999, which no task, archive entry or finding defines'
        ]);
    });
});
