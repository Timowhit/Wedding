/**
 * Pure rules for this repository's Claude Code hooks (see .claude/settings.json and
 * docs/architecture/quality-gates.md). Kept free of I/O so tests/unit/claude-hooks.test.js can
 * check them.
 */
import path from 'node:path';

const MIGRATION = /^src\/db\/migrations\/[^/]+\.sql$/;
const PRETTIER_FILES = /\.(js|cjs|mjs|json|md|ya?ml|css)$/;

/**
 * The edited file's path relative to the project, with forward slashes, or null when it is
 * outside the project.
 * @param {string} projectDir
 * @param {string|undefined} filePath
 * @returns {string|null}
 */
const projectPath = (projectDir, filePath) => {
    if (!projectDir || !filePath) return null;
    const relative = path.relative(projectDir, path.resolve(projectDir, filePath));
    if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    return relative.split(path.sep).join('/');
};

/**
 * Why an edit must not happen, or null to let it through.
 * @param {string} file - Project-relative path.
 * @param {{isShipped: (file: string) => boolean}} checks - isShipped: the file exists on origin/main.
 * @returns {string|null}
 */
const editRefusal = (file, { isShipped }) => {
    if (MIGRATION.test(file) && isShipped(file)) {
        return `${file} is a shipped migration: databases that already ran it would never see the change. Add a new numbered migration in src/db/migrations/ instead (docs/architecture/database-and-migrations.md).`;
    }
    if (file === 'public/css/themes.css') {
        return 'public/css/themes.css is generated: edit src/themes.js and run npm run build:themes.';
    }
    if (file === 'package-lock.json') {
        return 'package-lock.json is written by npm: change package.json and run npm install.';
    }
    return null;
};

// Reminders for files whose changes ripple into other systems (docs/architecture/feature-impact-matrix.md).
const REMINDERS = [
    {
        test: (f) => /^src\/i18n\/(en|es|fr|pt)\.js$/.test(f),
        text: 'Translations: the same key with matching {placeholders} and *emphasis* in en, es, fr and pt (tests/unit/i18n.test.js).'
    },
    {
        test: (f) => f === 'src/themes.js',
        text: 'Themes: run npm run build:themes so public/css/themes.css matches (a test fails otherwise).'
    },
    {
        test: (f) => f === 'public/sw.js',
        text: 'Service worker: bump VERSION if what is cached changes meaning; EVENT_PATHS only for pages read on the day (docs/architecture/offline-and-caching.md).'
    },
    {
        test: (f) => f === 'src/routes/index.js',
        text: 'Routes: put each route on an access chain; public routes go in tests/unit/route-access.test.js and vendor routes in tests/integration/vendor-role.test.js (docs/architecture/authorization-and-tenancy.md).'
    },
    {
        test: (f) => f === 'src/constants.js',
        text: "Constants: NAV_GROUPS, SETTINGS_SECTIONS and stored option ids are persisted in people's data, never rename one; new wedding sections may need ACTIVITY_SECTIONS."
    },
    {
        test: (f) => f === 'src/models/payments.js' || f === 'src/utils/invoices.js',
        text: 'Money: every screen, email and report reads these figures; keep NUMERIC/whole-cent arithmetic and check docs/architecture/financial-calculations.md.'
    },
    {
        test: (f) => f === 'src/validators/layout.js' || f === 'public/js/app.js',
        text: 'Venue layout: clampToRoom in src/validators/layout.js and its copy in public/js/app.js must stay the same; every feature must work without JavaScript.'
    },
    {
        test: (f) => MIGRATION.test(f),
        text: 'Migration: next free number, idempotent (IF NOT EXISTS), preserves data; never edit it once it is on main.'
    }
];

/**
 * Short reminders for an edited file, or an empty list.
 * @param {string} file - Project-relative path.
 * @returns {string[]}
 */
const editReminders = (file) => REMINDERS.filter((rule) => rule.test(file)).map((rule) => rule.text);

/**
 * Whether Prettier checks this file in npm run check (its own ignore files decide the rest).
 * @param {string} file
 * @returns {boolean}
 */
const isPrettierFile = (file) => PRETTIER_FILES.test(file);

export { projectPath, editRefusal, editReminders, isPrettierFile };
