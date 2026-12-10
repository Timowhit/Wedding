# Changelog

All notable changes to Forever Planner are documented here.

## [Unreleased]

- Updated copyright attribution and removed a stale ISC license reference from the README.

- Replaced the prior permissive ISC project license with proprietary, all-rights-reserved terms.
- Marked the npm package as UNLICENSED and private to prevent accidental publication to the npm registry.

This changelog begins with the current repository baseline. Earlier release
history has not been reconstructed; see the Git commit history for changes
made before this file was added.

## [2.0.0] - 2026-12-10

Initial documented baseline for the current 2.0.0 codebase.

### Product capabilities

- Wedding workspaces for professional planners and couples, including budgets,
  guests and RSVPs, vendors, checklists, decisions, schedules, seating charts,
  inspiration, playlists and files.
- Planner tools for leads, invoices, service packages, client communications,
  templates, questionnaires, business reporting and team/agency workflows.
- Vendor contracts, payment schedules, balances and wedding-level financial
  tracking.
- Event-day tools, including offline access to key schedule and vendor
  information, venue layouts and day-of coordination.
- Localization in English, Spanish, French and Brazilian Portuguese, plus
  configurable appearance themes.

### Platform and engineering

- Server-rendered Node.js and Express application using EJS and PostgreSQL.
- Session storage in PostgreSQL, with security controls including Helmet,
  CSRF protection, rate limiting and password hashing.
- Optional integrations for Google sign-in, email delivery, Stripe billing,
  Spotify and Unsplash.
- Automated checks using ESLint, Prettier, migration checks and Node's built-in
  test runner.
