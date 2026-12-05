/**
 * Refuses changes to shipped migrations: a migration on the base branch (origin/main by default)
 * must never be edited, renamed or deleted, because databases that already ran it would never
 * see the change. New migrations are fine.
 * Usage: npm run check:migrations [-- <base-ref>]
 * Outside CI a missing base ref is reported and skipped; in CI (CI=true) it fails.
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const MIGRATIONS_DIR = 'src/db/migrations/';

/**
 * Shipped migrations that a diff changes, from `git diff --name-status` output.
 * @param {string} nameStatus - Lines such as "M\tsrc/db/migrations/001_initial.sql" or "R100\told\tnew".
 * @returns {string[]} One message per changed shipped migration.
 */
const shippedMigrationChanges = (nameStatus) =>
    nameStatus
        .split('\n')
        .map((line) => line.split('\t'))
        .filter(([status, file]) => status && file?.startsWith(MIGRATIONS_DIR) && file.endsWith('.sql'))
        .filter(([status]) => status !== 'A')
        .map(([status, file, renamedTo]) => {
            if (status === 'M') return `${file} was edited`;
            if (status === 'D') return `${file} was deleted`;
            if (status.startsWith('R')) return `${file} was renamed to ${renamedTo}`;
            return `${file} changed (${status})`;
        });

const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const main = () => {
    const base = process.argv[2] || 'origin/main';
    try {
        git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
    } catch {
        const message = `check:migrations: base "${base}" not found (run git fetch).`;
        if (process.env.CI === 'true') {
            console.error(message);
            process.exitCode = 1;
        } else {
            console.warn(`${message} Skipped.`);
        }
        return;
    }
    // Compare the working tree (commits and uncommitted edits) with the point where this branch
    // left the base, so migrations added to the base since then are not mistaken for deletions.
    const mergeBase = git(['merge-base', base, 'HEAD']).trim();
    const diff = git(['diff', '--name-status', '-M', mergeBase, '--', MIGRATIONS_DIR]);
    const changes = shippedMigrationChanges(diff);
    if (changes.length > 0) {
        console.error(
            `Shipped migrations must never change (add a new numbered migration instead):\n- ${changes.join('\n- ')}`
        );
        process.exitCode = 1;
        return;
    }
    console.info(`check:migrations: no shipped migration changed since ${base}.`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();

export { shippedMigrationChanges };
