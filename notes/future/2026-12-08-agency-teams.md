# Agency plan: planning companies, shared client weddings and team workload (CLD-018)

- **Status:** APPROVED by the owner on 2026-12-08 (card in this plan's thread: "Approve, 5 planners included"), so `AGENCY_SEATS = 5`. Building in three releases under CLD-018 in [actions.md](../actions.md); release 1 merged on 2026-12-09 (PR #98, migration `052_agencies.sql`). Release 3 (Team page and notices) built 2026-12-21, so all three releases are done (CLD-018 archived). Release 2 (shared client weddings) built 2026-12-20 with migration `067_shared_weddings.sql`; leaving or removal also ends colleagues' company-made seats in the leaver's own weddings, not only theirs in colleagues' weddings (Claude's call for privacy, confirmed by the owner on a card 2026-12-21). Migration numbers in section 3 are no longer free: 052 and 053 are taken, so release 2 starts at 054 or later (checked 2026-12-09).
- **Date:** 2026-12-08, checked against `main` at commit `ecfd003`, with open pull requests #89 (plan comparison, `PLAN_COMPARISON`) and #93 (business view, CLD-071) read as well.
- **Source:** the owner chose "Build Agency-only features now" on the Agency plan card (thread "Make plan features more specific", PR #89): several planner accounts under one company, shared client weddings, team workload. Decision D2 of the [roadmap audit](2026-12-08-roadmap-feature-audit.md): an agency administrator sees each planner's revenue, pipeline and hours as totals only; leads and time entries stay private; planners are told in the app.
- **Method:** read `src/constants.js` (`PLANS`, `PLAN_FEATURES`, `PLAN_PRICES_USD`), `src/utils/billing.js`, `src/middleware/billing.js`, `src/middleware/auth.js`, `src/middleware/wedding.js`, `src/models/planner.js`, `src/models/invites.js`, migrations `000`, `008` and `037`, [authorization-and-tenancy.md](../../docs/architecture/authorization-and-tenancy.md) and [billing-and-entitlements.md](../../docs/architecture/billing-and-entitlements.md). No code was changed and no tests were run for this write-up.

## 1. What exists today

- **Tenancy** is per wedding (`wedding_members`, roles `owner`, `editor`, `client`, `viewer`, `vendor`, compared through `ROLE_RANK`) and per account (`user_id` on templates, library, packages, leads, time entries, calendar events). There is no company entity.
- **A planner wedding** is a wedding with `planner_managed = TRUE`; the planner is its `owner`. An `editor` already counts as "planner side" for decisions (`decisionPermissions`) and invoices (`invoicePermissions`). So a second planner on a wedding is already possible today, by an ordinary email invite as `editor`.
- **Billing** is one Stripe subscription per user (`users.plan`, `subscription_status`, `trial_ends_at`). `planAccess` turns that into `{status, plan, canWrite}`; `hasFeature` checks `PLAN_FEATURES`. The trial gives Professional. Agency is `$79` a month or `$790` a year, and today it buys nothing more than Professional.
- **Pricing pages:** PR #89 lists three Agency rows in `PLAN_COMPARISON` as `comingSoon: ['agency']`: `teamAccounts`, `sharedWeddings`, `workload`. The billing card says "(coming soon)" on two lines.
- **Business view:** PR #93 adds `/business` (Professional and Agency) with one planner's money, pipeline, workload and hours, built on `summarizeInvoice`. The agency rollup reuses its figures.

## 2. Design choices

### 2.1 The company: an `agencies` table, one company per planner

- A planner on the Agency plan creates **one** company (name only). They become its **administrator**. Other planners join by an email invite and become its **planners**.
- A person belongs to at most one company (`UNIQUE (user_id)`), which keeps "whose plan pays for me" and "who sees my totals" unambiguous.
- Only planner accounts can be invited; a couple account is told to become a planner first (`/settings` "Become a planner", existing).
- Roles inside the company are separate from wedding roles: `admin` and `planner` in `agency_members.role`, with their own small rank (`AGENCY_ROLE_RANK`) so nothing tests role strings. There is exactly one `admin` in the first release (the payer); a second admin and handing the company to someone else come later.

### 2.2 Who pays: the administrator's Agency subscription covers the team

- No Stripe change: no new product, price, plan name or per-seat billing. The administrator pays the existing Agency price; each planner in the company gets Agency features through it.
- `planAccess` stays the single source of truth. It gains one more input, the administrator's subscription (loaded with the user in `refreshSessionUser`), and grants `{status: 'active', plan: 'agency', source: 'agency'}` while that subscription is writable. A planner who also pays for their own plan gets whichever is better; nothing is cancelled for them, and the billing page tells them their company covers them so they can cancel their own plan in the Stripe portal.
- When the administrator's plan lapses, the team falls back to their own plan or trial, or becomes read-only like any lapsed planner. Nothing is deleted (billing rule 5).
- **Seats:** how many planners the Agency price includes is a pricing decision (section 9). The number is one constant, `AGENCY_SEATS`, counting the administrator, enforced when an invite is accepted (the company row is locked `FOR UPDATE`, so two acceptances at once cannot pass the limit). Pending invites do not use a seat.
- **Trial:** unchanged. The trial gives Professional, so a trial planner sees the team pages with an "Agency plan" note and a link to `/billing`, like a Solo planner sees leads. Letting the trial try team features would change what the trial includes, which is the owner's call; it is not part of this plan.

### 2.3 Shared client weddings: explicit membership, never implicit

- A company does **not** give its members access to each other's weddings. Access stays membership-based (`loadActiveWedding`, `MY_WEDDINGS`), so every existing query, guard and test keeps working unchanged.
- "Shared" means the wedding's owner adds a colleague from a list of their company's planners, in one step, without an email round trip. The colleague becomes an `editor` (planner side). The row records the company it came through (`wedding_members.agency_id`).
- The administrator does not see a planner's weddings unless a planner shares one with them. D2 is about totals, not about opening weddings.
- When a planner leaves or is removed from the company, the memberships they got through the company (`agency_id` set) in colleagues' weddings are removed in the same transaction. Their own weddings, leads, time entries, templates and invoices stay theirs: they belong to the person, not the company. Memberships added by an ordinary invite are not touched.
- Handing a whole wedding to a colleague (changing its owner) is a later step; the existing handover flow is for couples bringing in a planner and is not reused.

### 2.4 Team workload and the administrator's view (D2)

- A **Team** page for the administrator, one row per planner: weddings this month and over the next 12 months, overdue tasks, hours logged this month, invoiced and collected this month and this year, still owed, open leads and leads booked in the last 12 months. Plus a company total row.
- Figures come from the same functions as the business view (PR #93: `utils/business.js`, `summarizeInvoice`, `models/planner.js`), run once per planner, so a planner's own `/business` page and their row on the Team page always agree. Money is in integer cents.
- **Totals only.** The page query returns numbers per planner, never lead names, lead contacts, time entry notes or wedding names of weddings the administrator is not a member of. A test asserts that the page's HTML contains none of a planner's lead names, emails or time notes.
- **Planners are told.** A short notice ("Your company's administrator sees your totals: revenue, pipeline and hours. Never your individual leads or time entries.") on the invite acceptance page before joining, on `/leads`, `/time` and `/business` while in a company, and on the company page. It is in all four languages.
- Planners (not admins) see the company page with the member list and their own row only.

## 3. Schema (one numbered migration per release)

Next free numbers today: 049 and 050 are taken by open PRs #87 and #92, so these start at **052** (checked again before each PR).

**Release 1, `052_agencies.sql`:**

```sql
CREATE TABLE IF NOT EXISTS agencies (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS agency_members (
  agency_id UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT NOT NULL CHECK (role IN ('admin', 'planner')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (agency_id, user_id),
  UNIQUE (user_id)                       -- one company per person
);
CREATE UNIQUE INDEX IF NOT EXISTS agency_one_admin ON agency_members (agency_id) WHERE role = 'admin';
CREATE TABLE IF NOT EXISTS agency_invites (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id     UUID NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  invited_by    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invited_email TEXT NOT NULL,
  token         TEXT NOT NULL UNIQUE,  -- random bytes, like guests.rsvp_token
  expires_at    TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '7 days',
  accepted_at   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

- If the administrator deletes their account, the company and its memberships go with it (`ON DELETE CASCADE`); planners keep their own data and fall back to their own plan. The administrator is warned on the delete-account page while others are in the company.

**Release 2, `05x_shared_weddings.sql`:** `ALTER TABLE wedding_members ADD COLUMN IF NOT EXISTS agency_id UUID REFERENCES agencies(id) ON DELETE SET NULL;` (`SET NULL` keeps a shared colleague on the wedding if the company itself is deleted; the owner can remove them as usual.) The "every foreign key to weddings cascades or sets null" check in `schema-integrity.test.js` is unaffected; the test is extended to know the new column.

**Release 3:** no schema change.

## 4. Permissions and tenant isolation

| Who                                      | Company page           | Invite, remove, rename | Share own wedding with a colleague | Team page (totals)                |
| ---------------------------------------- | ---------------------- | ---------------------- | ---------------------------------- | --------------------------------- |
| Administrator, Agency plan writable      | yes                    | yes                    | yes                                | every planner's totals            |
| Planner in the company                   | yes (members, own row) | leave only             | yes, if covered by the company     | no (own figures on `/business`)   |
| Any of the above, company's plan lapsed  | read                   | no (read-only)         | no                                 | read (lapsed planners keep reads) |
| Planner outside the company, Solo or Pro | "Agency plan" note     | no                     | no                                 | no                                |
| Couple, client, viewer, vendor           | 404 (`requirePlanner`) | no                     | no                                 | no                                |

- Routes go on the `planner` chain (`requireLogin`, `requirePlanner`, `requirePlannerWrite`) plus `requireFeature('team')` with a new `PLAN_FEATURES.team = ['agency']`, and an agency guard (`loadAgency`, `requireAgencyAdmin`) that reads the company **through the session user's own membership**. No route takes a company id from the URL or form.
- Every agency query is scoped by `agency_members.user_id = req.session.user.id`. Removing or sharing names a colleague by user id, and the model only acts when that user is in the same company (`JOIN agency_members` on both sides); a forged id from another company changes nothing and answers 404.
- Sharing a wedding uses the existing `owner` chain for that wedding (only its owner shares it), then checks the colleague is in the owner's company in the same query that inserts the membership.
- Invites: single use, only for the invited email (like wedding email invites), 7-day expiry, rate-limited acceptance; links use `APP_URL`. The invite page shows the company name and the D2 notice before the person accepts.
- Every new `:id` route goes into `PARAM_TABLES` and the fingerprint in `tests/integration/role-matrix.test.js`; account-level routes go into the reviewed list in `vendor-role.test.js`.

## 5. Releases (one pull request each, each with its migration and access tests)

1. **Company and team accounts.** Migration 052; `/agency` page (create, rename, invite by email, list members and pending invites, remove, leave); `/agency/invite/:token` accept page with the D2 notice; `AGENCY_SEATS`; `planAccess` inherits the administrator's Agency plan; `PLAN_FEATURES.team`; billing page says when the company covers you; invite email through `sendLoggedEmail`. Switches the `teamAccounts` row in `PLAN_COMPARISON` from `comingSoon` to `feature: 'team'` and drops "(coming soon)" from that billing line.
2. **Shared client weddings.** `wedding_members.agency_id`; on a planner wedding's team settings, the owner picks a colleague to add as co-planner (and can remove them); leaving the company removes those memberships. The colleague's dashboard, calendar and search pick the wedding up through the existing membership queries. Switches `sharedWeddings`.
3. **Team workload and totals (D2).** The administrator's Team page, the planner notices on `/leads`, `/time`, `/business` and `/agency`. Depends on PR #93 (business view) being merged. Switches `workload`, and the last "(coming soon)" goes from the Agency card.

Each release updates [billing-and-entitlements.md](../../docs/architecture/billing-and-entitlements.md) and [authorization-and-tenancy.md](../../docs/architecture/authorization-and-tenancy.md), README routes, all four language files, and archives its part of CLD-018 when the last one merges.

## 6. Tests (by risk)

- **Unit:** `planAccess` with an inherited Agency plan (own plan better, worse, lapsed; admin lapsed; admin past due; couple; billing off), `hasFeature(…, 'team')`, the seat count, the invite and company-name validators.
- **Integration, isolation:** a second company's administrator, given the first company's ids, invite tokens and user ids in every route and form field, sees and changes nothing; a planner outside any company is refused; a couple, a client and a vendor get 404; an administrator cannot open a planner's wedding that was not shared; the Team page HTML holds no lead name, email or time note.
- **Integration, lifecycle:** invite accepted once only, by the invited email only, not after expiry; seat limit with two acceptances at once; a person already in a company cannot join another; removal and leaving drop the inherited plan on the next request and remove only company-made wedding memberships; administrator's plan lapses (team read-only, couples unaffected); administrator deletes their account.
- **Integration, money:** each planner's Team row equals their own `/business` figures, voids and refunds included.
- All four languages render each new page; JavaScript off; phone width.

## 7. Non-goals for these releases

Per-seat Stripe billing, a price or plan-name change, the administrator opening every company wedding, a second administrator, handing a company or a wedding to a colleague, company-level templates or branding, a company inquiry form, and changing what the trial includes.

## 8. Risks

- **Privacy (D2):** a figure that lets the administrator work out a single lead or entry (for example "1 open lead" with a name elsewhere). Mitigation: counts and sums only, no names; tested.
- **Billing:** a planner paying twice. Mitigation: the billing page says the company covers them; nothing is cancelled automatically, since subscription state is only written from Stripe.
- **Access drift:** company membership must never become wedding access by itself. Mitigation: no query joins `agency_members` to weddings except the share action; the role-matrix sweep covers the new routes.
- **Stripe:** this plan needs no change in the Stripe account. Claude cannot read the Stripe account from here; the owner should check the Agency product's description in Stripe does not promise a different number of planners than the one chosen in section 9.

## 9. Owner decision

**How many planners does the Agency price include?** Recommended: up to **5 planners, the administrator included**, enforced in the app with no Stripe change. A larger team is asked to contact you for now. Alternatives: unlimited planners (simplest, but one $79 subscription could cover a large company), or a different number.

**Decided 2026-12-08:** approved as written, with 5 planners included (the administrator counts as one).
