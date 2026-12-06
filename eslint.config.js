import js from '@eslint/js';
import globals from 'globals';

// Architecture boundaries (CLAUDE.md "Layers", docs/architecture/quality-gates.md): only src/models
// and src/db run SQL. Controllers may still use withTransaction and PG_ERRORS from models/db.js.
const SQL_OUTSIDE_MODELS = 'SQL belongs in src/models (see CLAUDE.md "Layers"); call a model function instead.';
const noSqlImports = [
    { name: 'pg', message: SQL_OUTSIDE_MODELS },
    { name: 'pg-pool', message: SQL_OUTSIDE_MODELS }
];
const noPoolImports = {
    group: ['**/models/db.js'],
    importNames: ['default', 'pool', 'testConnection'],
    message: SQL_OUTSIDE_MODELS
};
const noQueryCalls = {
    selector: "CallExpression[callee.type='MemberExpression'][callee.property.name='query']",
    message: SQL_OUTSIDE_MODELS
};

export default [
    { ignores: ['node_modules/', 'coverage/', '.superpowers/'] },
    js.configs.recommended,
    {
        files: ['**/*.js'],
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: globals.node
        },
        rules: {
            'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
            'no-var': 'error',
            'prefer-const': 'error',
            eqeqeq: ['error', 'always'],
            'no-throw-literal': 'error',
            'no-implicit-coercion': 'error',
            'no-console': ['error', { allow: ['info', 'warn', 'error'] }]
        }
    },
    {
        // src/app.js is the composition root: it hands the pool to the session store.
        files: ['src/**/*.js'],
        ignores: ['src/models/**', 'src/db/**', 'src/app.js'],
        rules: {
            'no-restricted-imports': ['error', { paths: noSqlImports, patterns: [noPoolImports] }],
            'no-restricted-syntax': ['error', noQueryCalls]
        }
    },
    {
        // Validators are pure: no database, network or email.
        files: ['src/validators/**/*.js'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    paths: noSqlImports,
                    patterns: [
                        {
                            group: ['**/models/db.js', '**/services/*'],
                            message: 'Validators are pure functions: no database or services.'
                        }
                    ]
                }
            ]
        }
    },
    {
        // Node tooling written as CommonJS (the Playwright screenshot script); its page.evaluate
        // callbacks run in the browser, hence the browser globals too.
        files: ['scripts/**/*.cjs'],
        languageOptions: { sourceType: 'commonjs', globals: { ...globals.node, ...globals.browser } }
    },
    {
        // Browser scripts: progressive enhancement only, no modules shared with the server.
        files: ['public/sw.js'],
        languageOptions: { sourceType: 'script', globals: globals.serviceworker }
    },
    {
        files: ['public/js/**/*.js'],
        languageOptions: { sourceType: 'script', globals: globals.browser }
    }
];
