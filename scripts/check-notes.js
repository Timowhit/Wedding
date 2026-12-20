/**
 * Records check for the task tracker, report only (CLD-077, owner decision A of 2026-12-08). It reads
 * `notes/actions.md`, `notes/archive.notes.md` and `notes/tester_findings.md` and warns about:
 * a ticked task still in actions.md, a tick that contradicts its Status, an ID that is both open and
 * archived, an ID used for two tasks, and a task line that names an ID nothing defines.
 * It never edits or archives anything (archiving stays a reviewed Claude pull request), and it always
 * exits 0 while the hand-written format settles.
 * Usage: npm run check:notes
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const FILES = Object.freeze({
    actions: 'notes/actions.md',
    archive: 'notes/archive.notes.md',
    findings: 'notes/tester_findings.md'
});
// The prefixes the actions.md legend defines.
const ID = /\b(?:ENG|CLD|SHR|REQ|QA)-\d+[a-z]?\b/g;
const TASK_LINE = /^- \[( |x|X)\] \*\*((?:ENG|CLD|SHR|REQ)-\d+[a-z]?)\*\*/;
const STATUS = /\|\s*Status:\s*([^|]+)/;
const HEADING = /^#{2,4} (.+)$/;
// A ticked box means done; these statuses say the task is still open or never finished.
const OPEN_STATUSES = Object.freeze(['Not Started', 'In Progress', 'Blocked', 'Needs Verification', 'Deferred']);

/**
 * The tasks listed in actions.md, one per task line, in file order.
 * @param {string} text - The contents of actions.md.
 * @returns {{id: string, line: number, ticked: boolean, status: string|null, refs: string[]}[]}
 */
const parseActions = (text) =>
    text.split('\n').flatMap((raw, index) => {
        const match = TASK_LINE.exec(raw);
        if (!match) return [];
        const status = STATUS.exec(raw)?.[1].trim() ?? null;
        const refs = [...new Set(raw.slice(match[0].length).match(ID) ?? [])].filter((ref) => ref !== match[2]);
        return [{ id: match[2], line: index + 1, ticked: match[1] !== ' ', status, refs }];
    });

/**
 * IDs that a document's headings define. A heading that archives only part of a task ("REQ-005
 * (part)", "the email part of CLD-026") still defines the ID, but does not close it.
 * @param {string} text - The contents of archive.notes.md or tester_findings.md.
 * @returns {{defined: Set<string>, closed: Map<string, number[]>}} closed maps each fully archived
 *     ID to the lines of the headings that archive it.
 */
const parseHeadings = (text) => {
    const defined = new Set();
    const closed = new Map();
    text.split('\n').forEach((raw, index) => {
        const heading = HEADING.exec(raw)?.[1];
        if (!heading) return;
        // Only the part before the title's colon names the records it archives.
        const ids = heading.split(':')[0].match(ID) ?? [];
        const partial = /\bpart\b/i.test(heading.split(':')[0]);
        for (const id of ids) {
            defined.add(id);
            if (!partial) closed.set(id, [...(closed.get(id) ?? []), index + 1]);
        }
    });
    return { defined, closed };
};

/**
 * Every problem the check reports, in a stable order.
 * @param {{actions: string, archive: string, findings: string}} texts - The three files' contents.
 * @returns {string[]} One readable warning per problem; empty when the records agree.
 */
const findProblems = ({ actions, archive, findings }) => {
    const tasks = parseActions(actions);
    const archived = parseHeadings(archive);
    const qa = parseHeadings(findings);
    const problems = [];
    const seen = new Map();
    for (const task of tasks) {
        const where = `${FILES.actions}:${task.line} ${task.id}`;
        if (seen.has(task.id)) problems.push(`${where}: ID already used on line ${seen.get(task.id)}`);
        else seen.set(task.id, task.line);
        if (task.ticked) {
            const open = OPEN_STATUSES.find((status) => task.status?.startsWith(status));
            problems.push(
                open
                    ? `${where}: ticked, but its Status says "${open}"`
                    : `${where}: ticked and still in actions.md; move it to the archive in a reviewed pull request`
            );
        }
        if (archived.closed.has(task.id))
            problems.push(`${where}: also archived (${FILES.archive}:${archived.closed.get(task.id).join(', ')})`);
    }
    for (const [id, lines] of archived.closed)
        if (lines.length > 1)
            problems.push(`${FILES.archive}:${lines[0]} ${id}: archived more than once (lines ${lines.join(', ')})`);
    for (const task of tasks)
        for (const ref of task.refs)
            if (!seen.has(ref) && !archived.defined.has(ref) && !qa.defined.has(ref))
                problems.push(
                    `${FILES.actions}:${task.line} ${task.id}: names ${ref}, which no task, archive entry or finding defines`
                );
    return problems;
};

const main = () => {
    const texts = Object.fromEntries(Object.entries(FILES).map(([key, file]) => [key, readFileSync(file, 'utf8')]));
    const problems = findProblems(texts);
    if (problems.length === 0) {
        console.info('Records check: actions.md and the archive agree.');
        return;
    }
    console.warn(`Records check (report only, ${problems.length} warning${problems.length === 1 ? '' : 's'}):`);
    for (const problem of problems) console.warn(`  ${problem}`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

export { parseActions, parseHeadings, findProblems };
