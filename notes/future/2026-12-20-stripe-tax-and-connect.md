# Stripe Tax, invoice taxes and currencies, and online invoice payment (CLD-020, CLD-035, CLD-033)

- **Status:** PROPOSED. The owner asked to start planning on 2026-12-20 (relayed via the project chat). Nothing here is approved to build until the decisions in section 5 are made.
- **Date:** 2026-12-20, checked against `main` at commit `be85110`.
- **Method:**
  - Read `src/services/stripe.js` (REST through `fetchJson`, pinned `STRIPE_API_VERSION` `2026-11-18.endive`), `src/models/invoices.js`, `summarizeInvoice` and `formatCurrency` (USD only), and the REQ-064 and REQ-067 archive records.
  - Read Stripe's public pricing pages on 2026-12-20 (sources in section 6).
  - No code was changed for this write-up.

## 1. What each task is about

There are two different sellers, and they need different tools:

| Task    | Who sells to whom                                                                           | What is missing today                                                                                                       |
| ------- | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| CLD-020 | Forever Planner sells subscriptions to planners                                             | No sales tax/VAT on Checkout; Stripe's receipts don't carry the planner's business name or tax ID; one USD price everywhere |
| CLD-035 | The planner sells their services to a couple (our invoices are records; nothing is charged) | No tax lines, no discounts, and USD only (`formatCurrency` is hard-coded)                                                   |
| CLD-033 | The same planner-to-couple sale, but the couple pays the planner online                     | Payments are only recorded by hand                                                                                          |

Stripe Tax fits CLD-020, where Forever Planner is the seller and holds the tax registrations. It does not fit CLD-035, where the planner is the seller and Forever Planner can't know their registrations. There the planner enters their own rates.

## 2. CLD-020: tax and business details on Forever Planner's own subscriptions

1. **Checkout and the customer portal:**
   - Turn on `automatic_tax[enabled]=true` and collect the billing address and an optional business tax ID (`tax_id_collection[enabled]=true`, `customer_update[name|address]=auto`).
   - Give each price a tax behaviour and the SaaS product tax code. Stripe then puts the planner's business name, address and tax ID on its invoices and receipts.
2. **Webhook:** keep the tax-inclusive or tax-exclusive amount Stripe reports. There is no money logic of ours to change, because plan state still comes only from Stripe.
3. **Owner-only setup (would become ENG tasks):**
   - Set the origin address in the Stripe Dashboard.
   - Add registrations where Forever Planner must collect tax. Stripe Tax only calculates where we are registered.
   - Decide who files the returns.
4. **Cost:**
   - Tax Basic charges 0.5% of each transaction where we are registered, with no monthly fee. It does not include registrations or filings.
   - Tax Complete starts at $90 a month and includes some US registrations and filings.
5. **Regional prices (optional):** either fixed local-currency prices per plan (more Stripe prices plus a currency picker on `/billing`), or Stripe's own adaptive pricing that converts at Checkout. This changes pricing, so it is the owner's call (P3).

## 3. CLD-035: taxes, discounts and currencies on planner invoices

1. **Currency:**
   - Add a planner setting (default USD), copied onto each invoice when it is issued. Changing the setting never changes old invoices.
   - `formatCurrency(amount, lang, currency)` gains the currency.
   - The business view adds up money per currency and never mixes currencies in one total.
2. **Tax:**
   - The planner keeps named rates in their library (for example "State sales tax 6.25%").
   - Each line can take a rate. Tax is worked out per line in whole cents, rounded half up, and the rate and name are copied onto the line so later edits don't rewrite issued invoices.
   - Totals show the subtotal, each tax and the total.
   - `summarizeInvoice` stays the only place money is worked out, with new unit tests for rounding.
3. **Discounts:** one discount per invoice, an amount or a percentage of the subtotal, applied before tax. It is shown as its own line on the invoice, the print copy and receipts.
4. **Migration:**
   - `invoices.currency`, `invoice_lines.tax_name` and `tax_rate`, `invoices.discount_*`, and a `tax_rates` library table owned by the account.
   - Existing invoices become USD with no tax or discount, so their totals stay the same.
   - Tests prove that existing totals are unchanged.

## 4. CLD-033: couples pay invoices online (Stripe Connect)

1. **Connecting:** a planner connects their own Stripe account from Settings (Connect onboarding, with Stripe-hosted pages for identity and bank details). We store only the account id and whether charges are enabled.
2. **Who carries fees and losses:** let Stripe charge the connected account directly and carry losses. Stripe's 2026-06-24 change allows this for Express accounts (`fees[payer]=account`, `losses[payments]=stripe`, which needs a newer API version than our pin).
   - Forever Planner then pays no Connect fees.
   - It also carries no liability for refunds or chargebacks the planner can't cover.
   - The other option, where we set pricing, costs $2 per active account a month plus 0.25% + 25¢ per payout.
3. **Paying:**
   - "Pay online" on the couple's invoice page creates a Checkout Session on the planner's account for the next installment due, or for the balance.
   - The amount is worked out on the server from `summarizeInvoice`, never taken from the form.
4. **Recording:**
   - A verified Connect webhook (`checkout.session.completed` and the refund events) records an `invoice_payments` row (`method = 'card'`).
   - Recording is idempotent on the Checkout Session id and runs under the existing invoice row lock.
   - Hand-recorded payments keep working.
5. **Permissions:**
   - Only clients of a planner wedding can pay.
   - The planner side sees what was paid, using the same `invoicePermissions`.
   - A void invoice can't be paid.
   - Every Stripe failure falls back to "pay as agreed with your planner".
6. **Order:** this needs CLD-035's currency first, so the Checkout amount matches the invoice's currency.

## 5. Decisions for the owner

Answered by the owner on 2026-12-22 (confirmed in the project chat): T1 not yet; T2 included (EU-style); P3 keep USD; C1 no platform fee; C2 yes, when building CLD-033, tested in Stripe test mode first; X1 planner default copied to each invoice.

| ID  | Question                                                             | Options                                                     | Suggested                                            |
| --- | -------------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------- |
| T1  | Where should Forever Planner collect sales tax/VAT on subscriptions? | US states where required / also EU-UK / not yet             | Ask your accountant; build the switch either way     |
| T2  | Are plan prices before or after tax?                                 | Tax added on top (US-style) / included (EU-style)           | Added on top for US prices                           |
| P3  | Should prices differ by country (regional pricing)?                  | Keep USD / fixed local prices / Stripe adaptive pricing     | Keep USD until there are non-US planners             |
| C1  | Should Forever Planner take a cut of online invoice payments?        | No platform fee / a small percentage                        | No fee at first: Stripe charges the planner directly |
| C2  | Can Forever Planner move to a newer Stripe API version for Connect?  | Yes when building CLD-033 / no                              | Yes, tested in Stripe test mode first                |
| X1  | Currency per planner, or per invoice?                                | Planner default copied to each invoice / picked per invoice | Planner default, copied to each invoice              |

## 6. Suggested order and sources

Suggested order: CLD-035 (no Stripe involved, so the lowest risk), then CLD-020 once T1 and T2 are decided, then CLD-033 once C1 and C2 are decided.

Sources, read 2026-12-20:

- [Stripe Tax pricing](https://stripe.com/en-us/tax/pricing)
- [Understanding Stripe Tax pricing](https://support.stripe.com/questions/understanding-stripe-tax-pricing)
- [Connect pricing](https://stripe.com/en-us/connect/pricing)
- [Express accounts: Stripe-owned pricing and loss liability (changelog 2026-06-24)](https://docs.stripe.com/changelog/dahlia/2026-06-24/express-connected-accounts-v1-stripe-owned-pricing-negative-balance-liability)
