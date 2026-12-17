# Contributing to Forever Planner

Thank you for taking the time to improve Forever Planner. Changes should
preserve the application's security, privacy, accessibility and reliability
for wedding planners and couples.

## Before you start

- For substantial changes, open an issue or discuss the proposed change first.
- Keep pull requests focused and explain the problem being solved.
- Check `CLAUDE.md` for repository-wide engineering rules.
- Consult the relevant documents in `docs/architecture/` before changing a
  system with documented invariants.
- Do not treat proposals or tester findings as approved requirements without
  confirmation.

## Development setup

### Requirements

- Node.js 22.9 or later.
- PostgreSQL.
- npm.

### Install

```sh
git clone https://github.com/Timowhit/Wedding.git
cd Wedding
npm install
cp .env.example .env
```

Set `DB_URL` and a strong `SESSION_SECRET` in your local `.env` file.
Configure optional services only when you need to work on them. Never commit
`.env`, credentials, tokens, customer records or other private data.

Create a local PostgreSQL database, then apply migrations:

```sh
npm run migrate
npm run dev
```

The application is available at `http://localhost:3000` by default.

## Making a change

1. Create a branch from the current `main` branch.
2. Make the smallest change that solves the problem.
3. Add or update tests for changed behavior, including authorization and
   tenant-isolation cases where relevant.
4. Update the appropriate architecture documentation when system behavior
   or invariants change.
5. Preserve server-rendered flows, progressive enhancement, responsive
   usability, accessibility and all supported locales.
6. Run the checks below and describe their results in your pull request.

## Quality checks

Run the repository's complete check command:

```sh
npm run check
```

This runs linting, formatting checks, migration checks and the test suite.

Integration tests use `TEST_DB_URL` and can drop and recreate that database's
`public` schema. Only point it at a disposable test database. The test
harness requires the database name to contain `test`, unless
`TEST_DB_DISPOSABLE=true` is explicitly set. Never point integration tests
at production or a database containing data you need.

If you cannot run a check, state which check was not run and why. Do not
describe an unrun check as passing.

## Security and privacy

- Scope every data operation to the authorized account, wedding or membership.
- Treat IDs supplied by a request as untrusted; resolve access on the server.
- Use parameterized SQL and the established model/service layers.
- Preserve CSRF protection, Content Security Policy, output escaping and
  existing middleware order.
- Do not log passwords, tokens, guest details, payment details or secrets.
- Do not introduce a dependency or external integration without explaining
  its security, maintenance and licensing implications.
- Report suspected vulnerabilities privately to the repository owner rather
  than publishing exploit details in an issue.

## Pull requests

A useful pull request includes:

- A concise summary and the reason for the change.
- The relevant issue or task reference, if one exists.
- The systems and user flows affected.
- Tests and checks run, including any that were skipped.
- Screenshots for meaningful user-interface changes, with private data
  removed.

Keep unrelated formatting, generated files and refactors out of the change.
