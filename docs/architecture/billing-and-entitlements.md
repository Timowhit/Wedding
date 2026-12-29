# Billing and entitlements

## 1. Purpose and scope

How planners pay (Stripe), what a planner may do at each subscription state, how plan features are gated, and the founding offer. Couples never pay. Invoices that planners send their own clients are a different system: see [financial-calculations.md](financial-calculations.md#invoices).

## 2. Components and files

| Concern                           | Where                                                                                                                                                                                                                                                             |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plans, prices, features, statuses | `src/constants.js`: `PLANS`, `PLAN_PRICES_USD`, `BILLING_INTERVALS`, `PLAN_FEATURES`, `PLAN_COMPARISON`, `TRIAL_DAYS`, `WRITABLE_SUBSCRIPTION_STATUSES`, `ENDED_SUBSCRIPTION_STATUSES`, `FOUNDING_TIERS`, `FOUNDING_SPOTS`                                        |
| Access decision (pure)            | `src/utils/billing.js`: `planAccess`, `hasFeature`, `foundingDiscountPct`, `planIncludes`, `planComparison`                                                                                                                                                       |
| Middleware                        | `src/middleware/billing.js`: `exposePlanAccess`, `requirePlannerWrite`, `requireFeature`; `applyPlanAccess` in `src/middleware/wedding.js`                                                                                                                        |
| Stripe REST client                | `src/services/stripe.js`: `STRIPE_API_VERSION`, `checkoutIdempotencyKey`, `isStripeConfigured`, `priceIdFor`, `planForPrice`, `couponFor`, `createCheckoutSession`, `retrieveCheckoutSession`, `createPortalSession`, `verifyStripeSignature`, `readSubscription` |
| Persistence                       | `src/models/billing.js`: `stripeEventSeen`, `recordStripeEvent`, `saveSubscription`; `src/models/founding.js`                                                                                                                                                     |
| Pages and webhook                 | `src/controllers/billing.js`; routes `/billing`, `/billing/checkout`, `/billing/portal`, `/billing/webhook`                                                                                                                                                       |
| Schema                            | `src/db/migrations/037_billing.sql` (subscription columns, `stripe_events`, the trial trigger), `008_planner_release.sql` (founding counter)                                                                                                                      |

## 3. Current implementation and data flow

### Access states

`exposePlanAccess` computes `req.planAccess` on every request from the freshly loaded user, so a trial ending or a webhook landing applies at once:

| `status`   | When                                | `canWrite` | Plan used for features                    |
| ---------- | ----------------------------------- | ---------- | ----------------------------------------- |
| `couple`   | not a planner                       | yes        | all (couples are never limited)           |
| `free`     | Stripe not configured               | yes        | all (nobody is limited)                   |
| `active`   | subscription `active` or `trialing` | yes        | stored plan, or Solo for an unknown price |
| `past_due` | Stripe is retrying a failed payment | yes        | stored plan                               |
| `trial`    | `users.trial_ends_at` in the future | yes        | Professional                              |
| `lapsed`   | anything else                       | **no**     | none; reads stay open, nothing is deleted |

A planner whose plan lapsed reads but changes nothing on the planner side: `requirePlannerWrite` on the `planner` chain sends non-GET requests to `/billing`; `applyPlanAccess` demotes them to viewer in planner weddings (`planLapsed: true`); cross-wedding writes such as the calendar pass `plannerSideWrites`. The couple (clients) keeps full use of a planner wedding. A planner whose plan ended starts no new weddings (`POST /weddings` has `requirePlannerWrite`). Their own library (messages, questionnaires, as well as packages on the `planner` chain) and business settings are read-only too (`accountWrite` in `src/routes/index.js`: `requirePlannerWrite` passes couples), and their public inquiry form takes nothing while their plan has no `leads` (Solo, or lapsed): `/inquire/:key` answers 404 as if the form were off and works again with the same link once they have a plan with leads (CLD-021). Billing pages use `billingPage` (no write check) so a lapsed planner can pay.

Features above Solo go in `PLAN_FEATURES` and are checked with `requireFeature` (today: `leads` for the lead pipeline and inquiry form, `business` for the business view, `automations` for a planner's own rules and `invoices` for invoices and client payments (CLD-056), all Professional and Agency; `team` for a planning company, Agency only). `requireFeature` names the smallest plan that has the feature when it sends a planner to `/billing`, or says what the feature is when given a message key (`requireFeature('automations', 'billing.needsAutomations')`, `requireFeature('business', 'billing.needsBusiness')`). `GET /automations` itself has no plan check: a Solo planner sees what already runs by itself, without rules or their controls (`showAutomations`, REQ-113); every other automations route keeps `requireFeature`. Automations also check their owner's plan when they run, since the person who books a vendor or approves a decision is usually someone else. A lapsed planner may still read what they have. Invoices check the plan of the person on the planner side after their role (`invoicesPlan` in the `invoiceReader`, `invoiceManager` and `invoiceRemover` chains): a Solo planner is sent to `/billing`, while the couple (clients, whose access is never limited) and a lapsed planner still read existing invoices; invoice reminders are unchanged.

### Planning companies (Agency)

A planner on the Agency plan can start one planning company (`agencies`, `agency_members`, migration 052) and becomes its administrator; up to `AGENCY_SEATS` (5) planners, the administrator included, can be in it. The administrator's own Agency subscription covers every planner in it: `findUserById` loads the person's company with the administrator's plan and subscription status on every request (`user.agency`), and `planAccess` grants `{status: 'active' | 'past_due', plan: 'agency', source: 'agency'}` while `agencyCovers` holds (the administrator's plan is `agency` and its status is in `WRITABLE_SUBSCRIPTION_STATUSES`). Agency is the top plan, so this wins over a planner's own Solo, Professional or trial; the administrator's own access stays `source: 'own'`. When the administrator's plan ends or a planner leaves or is removed, the next request falls back to the planner's own plan or trial, or to read-only. Nothing in Stripe changes: no per-seat price, and a covered planner who still pays for a plan of their own is told on `/billing` and `/agency` that they can cancel it in the portal; it is never cancelled for them, since subscription state is written only from Stripe. The trial stays Professional, so trying the company needs a paid Agency plan. Seats are checked when an invite is created and again, with the company row locked, when it is accepted. Sharing a client wedding with a colleague (CLD-018 release 2) needs `team` too, so it stops while the administrator's plan is not active; co-planner seats already made stay.

### What the pricing pages promise

The landing page and `/billing` show each plan's cards and a comparison table (`partials/plan-compare.ejs`) built by `planComparison()` from `PLAN_COMPARISON`. A row with `feature` is marked from `PLAN_FEATURES`, so the table always matches `requireFeature`; a row with `comingSoon` is an unbuilt feature (none today: all three Agency team rows are built, CLD-018); every other row is in every plan. Unit tests fail if a `PLAN_FEATURES` key has no row or a row names an unknown feature.

### Stripe

- REST through `fetchJson` (no Stripe SDK); tests fake `fetch`.
- **Checkout:** `POST /billing/checkout` reads a plan and interval from a fixed list, maps them to an env price id, applies the founding coupon (`couponFor(foundingPct)`), and redirects only to a `checkout.stripe.com` URL. A planner with a live subscription is sent to the portal instead. The request carries an `Idempotency-Key` (`checkoutIdempotencyKey`: a hash of everything sent plus a ten-minute window), so a double submit or a second tab with the same choice gets the same session back rather than a second checkout; a 409 (the first request still running) is retried once after a second.
- **Return from Checkout:** `/billing?session_id=cs_…` re-reads the session from Stripe by id (format-checked) and saves it only when `client_reference_id` is this planner, it is `complete` and it has a subscription. The query string is never trusted beyond the id.
- **Portal:** plan changes, card, Stripe invoices and cancelling.
- **Webhook** `POST /billing/webhook`: CSRF-exempt, gets the raw body (`src/app.js`) for `verifyStripeSignature` (HMAC-SHA256 of `timestamp.body`, five-minute tolerance, constant-time compare). Events already in `stripe_events` are acknowledged and skipped. `customer.subscription.created|updated|deleted` go through `saveSubscription`, which ignores a report older than the last one applied and a report about another subscription while the saved one is live. Stripe's event times are whole seconds, so when the saved state came from a report made in the same second (`isSameSecondReport`), the webhook reads the subscription back from Stripe (`retrieveSubscription`) and saves that as of now instead of trusting arrival order (CLD-021); if Stripe cannot be read, the event is applied as before. The event is recorded after it is applied, so a crash makes Stripe retry it.
- **API version:** every request sends `Stripe-Version: STRIPE_API_VERSION`, so the account's default version in the dashboard cannot change what the app sends or reads. Webhook payloads follow the webhook endpoint's own API version, set in the Stripe dashboard; keep it on a version whose subscription objects `readSubscription` reads (it accepts the current period on the item or on the subscription). Change the constant only together with the fields read here and a test-mode checkout.
- Subscription state is only written from Stripe (the webhook or a Checkout session read back by id), never from a form.
- Without the Stripe settings (`isStripeConfigured`: secret key, webhook secret and every price), billing is off and nobody is limited.

### Online invoice payments (Stripe Connect, CLD-033)

Separate from the app's own billing: couples pay a planner's invoice into the planner's own Stripe account. Owner decisions (2026-12-22): no platform fee (C1); built on the newer API version and tried in test mode first (C2).

- **Step 1, connecting (built):** Settings > Your business > Online payments (`src/controllers/stripe-connect.js`, `planner` chain).
  - `POST /settings/payments/connect` creates the planner's account once. It is an Express-dashboard account with `controller[fees][payer]=account` and `controller[losses][payments]=stripe` (Stripe's 2026-06-24 change), so Stripe charges the account its own fees and carries losses the account cannot cover. Forever Planner pays no Connect fees and holds no liability.
  - The request's idempotency key is `connect-account-<user id>`, and `saveConnectedAccount` keeps the first id, so two clicks make one account. The planner is then redirected to a one-time Stripe onboarding link (`createAccountLink`, only a `connect.stripe.com` URL is followed).
  - `GET /settings/payments/return` reads the account back from Stripe by the planner's own stored id (`retrieveConnectedAccount`), never from the URL, and records `users.stripe_charges_enabled`. `GET /settings/payments/refresh` replaces an expired link.
  - Only `users.stripe_account_id` and `stripe_charges_enabled` are kept (migration 073). Stripe holds identity and bank details.
  - Connect needs only `STRIPE_SECRET_KEY` (`isConnectConfigured`). Without it the panel says online payments are not set up and nothing is sent. A Stripe failure keeps the planner on Settings with a message, and only the reason is logged.
- **Step 2, paying (built):** `src/controllers/online-payments.js`.
  - Only the planner's clients pay (`invoicePermissions(...).canPay`, `requireInvoiceRight('pay')`, the `invoicePayer` chain). The planner side is told so, and viewers and vendors get a 404.
  - The couple's invoice page offers "Pay … by card" only when the issuing planner's account can take payments (`payeeAccount`: `issuer_id`'s `stripe_charges_enabled`) and something is due (`amountDueNow`: the next installment still owed, otherwise the balance; nothing on a void or paid invoice). Otherwise `POST /invoices/:id/pay` says to pay as agreed with the planner.
  - The amount comes only from `summarizeInvoice`, never from the form. The Checkout Session is a direct charge on the planner's account (`Stripe-Account` header, `createInvoiceCheckout`), with no application fee (owner decision C1). It carries `metadata[invoice_id]` and an idempotency key over everything sent, so a double submit gets the same session.
  - The payment is recorded once per session (`invoice_payments.stripe_session_id`, unique, migration 074; `recordOnlinePayment` under the invoice row lock), by whichever comes first:
    - The couple's return, `GET /invoices/:id/paid?session_id=…`: the id is format-checked and read back from the planner's account. It is recorded only if it is `paid`, names this invoice and is in its currency.
    - The Connect webhook, `POST /billing/connect-webhook`: CSRF-exempt, raw body, signed with `STRIPE_CONNECT_WEBHOOK_SECRET`, deduplicated in `stripe_events`. It records only when `event.account` is the issuing planner's account.
  - The money is already taken by then, so it is recorded even if the invoice was voided meanwhile, and the planner can refund it. The row is `method = 'card'`, dated today in the wedding's zone.
  - Stripe failures say to try again or pay as agreed. Without the Connect secret, the webhook answers 404.
- **Step 3, refunds (built):** the planner refunds in their own Stripe dashboard; the app never starts a refund.
  - The payment row keeps the Checkout Session's PaymentIntent (`invoice_payments.stripe_payment_intent`, migration 075). The Connect webhook's `refund.created` and `refund.updated` events find the payment by it.
  - A refund is recorded once per Stripe refund id (`stripe_refund_id`, unique), only when its status is `succeeded`, it came from the issuing planner's account and it is in the invoice's currency. It is a `kind = 'refund'`, `method = 'card'` row dated today in the wedding's zone.
  - The money has already gone back, so it is recorded whatever the invoice's state and is not checked against `refundTooLarge`; the invoice page flags an over-refund as usual.
  - `refund.failed` takes a recorded refund off again (the money went back to the planner's balance).
  - A refund made in Stripe should not also be recorded by hand: it would count twice.

### Setting up Stripe

Do it in test mode first (ENG-012), then again in live mode.

1. Create three products (Solo, Professional, Agency), each with a monthly and a yearly price matching `PLAN_PRICES_USD`, and put the six price ids in `STRIPE_PRICE_{SOLO,PROFESSIONAL,AGENCY}_{MONTH,YEAR}`.
2. Create three coupons, 40%, 30% and 20% off with duration "forever", for the founding tiers, in `STRIPE_COUPON_{40,30,20}`. The founding planners' 30 free days need no setup: Checkout sends them as a trial period.
3. Add a webhook endpoint `<APP_URL>/billing/webhook` sending `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`.
4. In the customer portal settings, allow switching between the six prices, updating the card and cancelling.
5. Put the secret key in `STRIPE_SECRET_KEY`, then run one Checkout and one portal cancel and check that `/billing` shows the plan and then the cancellation.
6. For online invoice payments (CLD-033), turn on Connect in the Stripe dashboard and complete the platform profile, then connect a test planner from Settings > Your business and check that the panel says it is ready.
7. Add a second webhook endpoint `<APP_URL>/billing/connect-webhook` listening to events on **connected accounts**, sending `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `refund.created`, `refund.updated` and `refund.failed`, and put its signing secret in `STRIPE_CONNECT_WEBHOOK_SECRET`. Then pay a test invoice as the couple with a test card and check that the payment appears once. Refund part of it in the Stripe dashboard and check that the refund appears once.

### Trial and founding offer

- A database trigger (`users_start_planner_trial`, migration 037) sets `trial_ends_at` to now + 14 days whenever an account becomes a planner. `TRIAL_DAYS = 14` in `constants.js` is the same number for display: change both together, through a new migration. Planners who existed before billing got 14 days from the migration that added it.
- **A planner's playground trial (`/try`, `as=planner`, REQ-114)** is a real planner account with `is_trial` set, so the trigger gives it Professional access through `planAccess` like any planner's trial. `createPlannerTrial` makes its weddings without `createClientWedding`, so it never takes a founding number. `convertTrial` clears `trial_ends_at` in the same `UPDATE` that sets `account_type`, so the trigger starts a fresh 14 days at sign-up; the founding number comes with the first client wedding added after that. Signing up as a couple instead keeps the weddings as the couple's own and deletes the leads, automations, time entries and invoices. What reaches other people or services (inquiry form, invoice emails, Stripe Connect, checkout, invitations, new client weddings) is behind `requireRealAccount`. The example invoice has no payments, so it and its wedding can be deleted after sign-up.
- **Founding Planner Program (CLD-105, owner decisions 2026-12-22):** a founding planner's first Professional subscription starts with `FOUNDING_TRIAL_DAYS` (30) free days, given by Stripe Checkout: `processCheckout` sends `subscription_data[trial_period_days]` when `foundingTrialDays(user, plan)` says so (a founding number, Professional, and no subscription ever saved, so it is given once). Stripe takes the card at Checkout and charges nothing until the free days end; the subscription is `trialing` meanwhile, which counts as paid access, and plan state still comes only from Stripe. `/billing` says so to a planner who qualifies. The app's own 14-day trial is the same for everyone (owner's choice on a card, 2026-12-23). Founding planners also get a feedback channel: `/feedback` (founding planners only, 404 for anyone else, `feedbackLimiter`) emails their message to `FEEDBACK_EMAIL` with replies going to them (`sendFeedback`); until that is set, or without SMTP, the page says the channel is not open yet.
- Founding numbers are handed out inside the transaction that creates a planner's first planner wedding (or accepts a handover), locking the single `founding_counter` row; `users.founding_number` is `UNIQUE` and limited to 1–300 by the database, new numbers stop at `FOUNDING_SPOTS` (100). The discount is stored in `users.founding_pct` when claimed, so earlier numbers keep their 40%.
- The planner sign-up button on `/start` and `/register?as=planner` reads "Claim my founding membership" while `countFoundingSpotsLeft()` is above zero and "Create my free planner account" after (REQ-006), with "No credit card required" under it; the founding note says the discount comes off the subscription on any plan and interval.

Setup steps for the Stripe account are in README "Billing (Stripe)".

## 4. Rules and invariants

1. Never decide paid access in a view or from client input; use `req.planAccess`, `requirePlannerWrite`, `requireFeature` and `applyPlanAccess`.
2. A new planner-only feature above Solo is a `PLAN_FEATURES` entry plus `requireFeature` on its routes, plus `feature` on its `PLAN_COMPARISON` row so the pricing pages say so; changing what a plan includes is a pricing decision for the owner.
3. A new planner-side write route goes on the `planner` chain (or checks `planAccess.canWrite`); a lapsed plan must never block the couple.
4. Webhook handling stays idempotent, order-safe and signature-checked; it must answer 2xx quickly for events it ignores.
5. Never delete or hide data when a plan lapses.

## 5. Dependencies

Planning companies (`user.agency` from `findUserById`, see [authorization-and-tenancy.md](authorization-and-tenancy.md#planning-companies)), authorization (`applyPlanAccess`, [authorization-and-tenancy.md](authorization-and-tenancy.md)), calendar (`plannerSideFilter`), leads and inquiry form (`requireFeature('leads')`), business view (`requireFeature('business')`), automations (`requireFeature('automations', …)` and `runAutomations`), plan banner partial (`partials/plan-banner.ejs`), landing and `/start` pages (founding count), i18n `billing.*` keys.

## 6. Common mistakes

- Gating with `user.plan === 'professional'` instead of `hasFeature`.
- Adding a planner write route on the `account` chain (skips `requirePlannerWrite`).
- Trusting `session_id` contents or a redirect URL from Stripe without the host check.
- Changing `TRIAL_DAYS` without the trigger, or editing migration 037.

## 7. Failure scenarios and recovery

| Failure                                | Behaviour                                                                 |
| -------------------------------------- | ------------------------------------------------------------------------- |
| Stripe down or slow (5 s timeout)      | `ServiceError` → flash `billing.unavailable` on `/billing`; nothing saved |
| Bad webhook signature or JSON          | 400; nothing saved                                                        |
| Duplicate or out-of-order webhook      | skipped by `stripe_events` and the `reportedAt` comparison                |
| Customer id already on another account | logged, event recorded, nothing changed                                   |
| Price not configured                   | warning logged; the planner gets Solo features                            |
| Known gaps                             | CLD-021 (same-second webhook events), CLD-019 (billing emails)            |

## 8. Tests and verification

`tests/unit/billing.test.js` (`planAccess`, `hasFeature`, founding tiers), `tests/unit/stripe.test.js` (idempotency key, 409 retry), `tests/integration/billing.test.js` (checkout, its version and idempotency headers, portal, webhook signature, event de-duplication, ordering, lapsed read-only, couples unaffected), `tests/integration/planner.test.js` (founding claims under concurrency), `tests/integration/leads.test.js` (feature gate), `tests/integration/business.test.js` (business view figures and isolation; its plan gate is in `billing.test.js`), `tests/integration/automations.test.js` (gate, Solo owner's rules not run, lapsed read-only). Never call live Stripe in tests.

## 9. Related documentation

README "Billing (Stripe)" and "Planners and the founding offer" · [authorization-and-tenancy.md](authorization-and-tenancy.md) · [integrations-and-notifications.md](integrations-and-notifications.md)
