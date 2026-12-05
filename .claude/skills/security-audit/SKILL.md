---
name: security-audit
description: Use when asked to review Forever Planner's security, or a branch or feature for vulnerabilities - authentication, tenant isolation, IDOR, CSRF, XSS, SQL injection, uploads, Stripe webhooks, public links, rate limits, secrets and information disclosure. Evidence-based; never destructive.
argument-hint: '[scope: whole app, a route prefix, a PR or branch]'
---

# Security audit

Scope: $ARGUMENTS (default: the current branch's diff against `main`; say which scope you chose).

Ground rules: read code and run local tests only. Never test against production or a shared database, never use real customer data, never send email or call Stripe. Every finding needs evidence; an idea without evidence is a "concern", not a vulnerability.

## 1. Map the attack surface

- Routes in scope from `src/routes/index.js` with their chains. Public routes are listed in `tests/unit/route-access.test.js`; vendor routes in `tests/integration/vendor-role.test.js`.
- Read [authorization-and-tenancy.md](../../../docs/architecture/authorization-and-tenancy.md) and, as relevant, [billing-and-entitlements.md](../../../docs/architecture/billing-and-entitlements.md), [integrations-and-notifications.md](../../../docs/architecture/integrations-and-notifications.md), [offline-and-caching.md](../../../docs/architecture/offline-and-caching.md).

## 2. Check each area

| Area                        | What to verify (with the file that proves it)                                                                                                                                                                  |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication and sessions | `requireLogin`; session regenerated on sign-in/out; `fp.sid` flags; `refreshSessionUser` re-reads the user; password hashing and dummy-hash timing (`utils/password.js`); Google email verified before linking |
| Authorization and tenancy   | Every model query on wedding data has `wedding_id` from `req.wedding`; account data has `user_id` from the session; role checks via `ROLE_RANK` helpers; lapsed planner demotion; vendor deny-by-default       |
| IDOR                        | For each `:id` route: is the lookup `WHERE id = $1 AND wedding_id = $2` (or through a parent of the wedding)? Write or run a test with another wedding's id and assert 404/400 and no change                   |
| CSRF                        | Global `csrfProtection`; exemptions only `/reminders/unsubscribe` (HMAC) and `/billing/webhook` (signature); multipart only on `UPLOAD_PATHS` with `verifyUploadCsrf` after the role check                     |
| XSS and CSP                 | `<%-` only for `include()` and view helpers; no inline script/style (`tests/unit/views-csp.test.js`); CSP hosts in `src/app.js`; email HTML escapes user text                                                  |
| SQL injection               | Parameterized queries; dynamic SQL fragments built only from constants; ESLint layer rules pass                                                                                                                |
| Input validation            | Validators trim, bound lengths, check choices and UUIDs; server never trusts client `required`/`maxlength`; body size limits in `src/app.js`                                                                   |
| Uploads and downloads       | `detectFileType` (no HTML/SVG), size and quota limits, `sandbox`/`nosniff`/`no-store` on download, vendor limited to own files, lists never select `data`                                                      |
| Secrets and sensitive data  | Nothing secret in the repo (`tests/unit/repo-hygiene.test.js`), no secrets or guest/payment data in logs, `PUBLIC_COLUMNS` excludes `password_hash`, calendar feed carries no notes or amounts                 |
| Stripe                      | Signature check with tolerance, raw body, idempotent `stripe_events`, ordering by `event.created`, state never from forms, Checkout session read back by id, redirect host check                               |
| Public links                | Token entropy, rate limiter, `noindex`, `private, no-store`, data limited to the link's purpose, expiry and single use for invites                                                                             |
| Rate limiting and abuse     | Limiters on login, register, password, invites, RSVP, inquiry, uploads, search, calendar feed, invoice email; per-process memory (README)                                                                      |
| Errors and disclosure       | Generic translated error pages; details only in logs; 404 rather than 403 where existence would leak                                                                                                           |

## 3. Prove or dismiss

For each suspected issue, try to confirm it locally: a failing integration test (preferred), or a reproducible request sequence against `npm run dev` on a throwaway database. If it cannot be confirmed, keep it as a concern with what would confirm it.

## 4. Report

One entry per finding, most severe first:

```
ID / title
Severity: Critical | High | Medium | Low | Informational   Status: Confirmed | Concern (unverified)
Location: file:line and route
Evidence: code excerpt, test name or request/response
Impact: who can do what to whom
Fix: smallest change, and the regression test to add
```

Severity guide: tenant or privacy breach, auth bypass or payment manipulation = Critical/High (P0); exploitable with preconditions = Medium; hardening = Low. Record confirmed issues as `CLD-` tasks in `notes/actions.md` with priority, and say which tests were run (PASS/FAIL/NOT RUN).
