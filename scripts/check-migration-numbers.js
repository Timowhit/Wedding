/**
 * Refuses a new migration whose number clashes or would run out of order (CLD-076). A migration
 * this branch adds must use a number that is not on the base branch, not added by another open
 * pull request against the same base, and greater than the highest number on the base branch:
 * `src/db/migrate.js` tracks applied files by name, so a lower number merged late would run after
 * higher ones on databases that are already up to date.
 * Usage: npm run check:migration-numbers [-- <base-ref>]
 * The open pull request comparison needs GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER (set in CI);
 * without them, or when the GitHub API cannot be read, it is skipped with a notice and passes.
 */
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const MIGRATIONS_DIR = 'src/db/migrations/';
const MIGRATION_NAME = /^(\d{3})_[A-Za-z0-9_-]+\.sql$/;
const GITHUB_API = 'https://api.github.com';
const API_TIMEOUT_MS = 10_000;
const PAGE_SIZE = 100;
// A runaway pagination loop stops here; the repository has far fewer open pull requests.
const MAX_PAGES = 10;

/**
 * The three-digit number of a migration file, from its path or name.
 * @param {string} file - For example "src/db/migrations/058_menu.sql".
 * @returns {string|null} "058", or null when the name is not NNN_name.sql.
 */
const migrationNumber = (file) => MIGRATION_NAME.exec(file.split('/').pop())?.[1] ?? null;

/**
 * Migration files a diff adds, from `git diff --name-status` output.
 * @param {string} nameStatus - Lines such as "A\tsrc/db/migrations/058_menu.sql".
 * @returns {string[]} The added migration file names, without the directory.
 */
const addedMigrations = (nameStatus) =>
    nameStatus
        .split('\n')
        .map((line) => line.split('\t'))
        .filter(([status, file]) => status === 'A' && file?.startsWith(MIGRATIONS_DIR) && migrationNumber(file))
        .map(([, file]) => file.slice(MIGRATIONS_DIR.length));

/**
 * Why each added migration's number cannot be used.
 * @param {object} input
 * @param {string[]} input.added - Migration file names this branch adds.
 * @param {string[]} input.baseFiles - Migration file names on the base branch.
 * @param {string} input.base - The base branch's name, for messages.
 * @param {Array<{ number: number, files: string[] }>} [input.openPulls] - Migration files other open
 *   pull requests add.
 * @param {number|null} [input.pullNumber] - This pull request's number, when known.
 * @returns {string[]} One message per problem; empty when every number is fine.
 */
const numberProblems = ({ added, baseFiles, base, openPulls = [], pullNumber = null }) => {
    const baseNumbers = baseFiles.map(migrationNumber).filter(Boolean);
    const highest = baseNumbers.reduce((max, n) => (n > max ? n : max), '');
    const self = pullNumber ? `PR #${pullNumber}` : 'this branch';
    const problems = [];
    for (const file of added) {
        const number = migrationNumber(file);
        const onBase = baseFiles.filter((other) => migrationNumber(other) === number);
        if (onBase.length > 0) {
            problems.push(`${file} in ${self} uses number ${number}, already used on ${base} by ${onBase.join(', ')}`);
        } else if (number < highest) {
            problems.push(
                `${file} in ${self} uses number ${number}, lower than ${base}'s highest (${highest}): it would run out of order`
            );
        }
        for (const pull of openPulls) {
            if (pull.number === pullNumber) continue;
            for (const other of pull.files.filter((name) => migrationNumber(name) === number)) {
                problems.push(`${file} in ${self} uses number ${number}, also added by ${other} in PR #${pull.number}`);
            }
        }
    }
    return problems;
};

const git = (args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

const getJson = async (path, token) => {
    const response = await fetch(`${GITHUB_API}${path}`, {
        headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28'
        },
        signal: AbortSignal.timeout(API_TIMEOUT_MS)
    });
    if (!response.ok) throw new Error(`GitHub API ${path} answered ${response.status}`);
    return response.json();
};

const getAllPages = async (path, token) => {
    const items = [];
    for (let page = 1; page <= MAX_PAGES; page += 1) {
        const batch = await getJson(
            `${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE_SIZE}&page=${page}`,
            token
        );
        items.push(...batch);
        if (batch.length < PAGE_SIZE) break;
    }
    return items;
};

/**
 * Migration files added by the other open pull requests against the base branch.
 * @returns {Promise<Array<{ number: number, files: string[] }>>}
 */
const readOpenPulls = async ({ repository, token, baseBranch, pullNumber }) => {
    const pulls = await getAllPages(
        `/repos/${repository}/pulls?state=open&base=${encodeURIComponent(baseBranch)}`,
        token
    );
    const result = [];
    for (const pull of pulls.filter((p) => p.number !== pullNumber)) {
        const files = await getAllPages(`/repos/${repository}/pulls/${pull.number}/files`, token);
        const added = files
            .filter((f) => f.status === 'added' && f.filename.startsWith(MIGRATIONS_DIR) && migrationNumber(f.filename))
            .map((f) => f.filename.slice(MIGRATIONS_DIR.length));
        if (added.length > 0) result.push({ number: pull.number, files: added });
    }
    return result;
};

const main = async () => {
    const base = process.argv[2] || 'origin/main';
    try {
        git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
    } catch {
        const message = `check:migration-numbers: base "${base}" not found (run git fetch).`;
        if (process.env.CI === 'true') {
            console.error(message);
            process.exitCode = 1;
        } else {
            console.warn(`${message} Skipped.`);
        }
        return;
    }
    const mergeBase = git(['merge-base', base, 'HEAD']).trim();
    // Committed and uncommitted files alike: the working tree against where the branch left the base.
    const tracked = addedMigrations(git(['diff', '--name-status', mergeBase, '--', MIGRATIONS_DIR]));
    const untracked = git(['ls-files', '--others', '--exclude-standard', '--', MIGRATIONS_DIR])
        .split('\n')
        .filter((file) => file && migrationNumber(file))
        .map((file) => file.slice(MIGRATIONS_DIR.length));
    const added = [...new Set([...tracked, ...untracked])];
    if (added.length === 0) {
        console.info('check:migration-numbers: this branch adds no migration.');
        return;
    }
    const baseFiles = git(['ls-tree', '--name-only', base, MIGRATIONS_DIR])
        .split('\n')
        .filter(Boolean)
        .map((file) => file.slice(MIGRATIONS_DIR.length));
    const baseBranch = base.replace(/^origin\//, '');

    const pullNumber = Number.parseInt(process.env.PR_NUMBER ?? '', 10) || null;
    const { GITHUB_TOKEN: token, GITHUB_REPOSITORY: repository } = process.env;
    let openPulls = [];
    let comparedPulls = false;
    if (token && repository && pullNumber) {
        try {
            openPulls = await readOpenPulls({ repository, token, baseBranch, pullNumber });
            comparedPulls = true;
        } catch (error) {
            // A rate limit or outage must not fail every pull request: say so and check only the base.
            console.info(`::notice::check:migration-numbers: open pull requests not compared (${error.message}).`);
        }
    } else {
        console.info('check:migration-numbers: open pull requests not compared (no GITHUB_TOKEN or PR_NUMBER).');
    }

    const problems = numberProblems({ added, baseFiles, base: baseBranch, openPulls, pullNumber });
    if (problems.length > 0) {
        console.error(
            `Migration numbers must be unused and above ${baseBranch}'s highest (rename the newer, unshipped file):\n- ${problems.join('\n- ')}`
        );
        process.exitCode = 1;
        return;
    }
    const where = comparedPulls ? `${baseBranch} and in other open pull requests` : baseBranch;
    console.info(`check:migration-numbers: ${added.join(', ')} free on ${where}.`);
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();

export { migrationNumber, addedMigrations, numberProblems };
