# Financial calculations

## 1. Purpose and scope

Where every money figure in the app comes from: vendor contracts and payments, the wedding budget, payments due across weddings, and planner invoices with installments, payments, refunds and receipts. Planner subscriptions are in [billing-and-entitlements.md](billing-and-entitlements.md).

## 2. Components and files

| Concern                           | Where                                                                                                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vendor and budget figures         | `src/models/payments.js`: `vendorMoneySql`, `findVendorMoney`, `findMoneySummary`, `findCommittedByWedding`, `findBudgetCategoryTotals`, `findPaymentsDue`, `findBudgetOverview`, `findPlannerPaymentsDue`, `countPlannerOverdue`, payment CRUD |
| Status rules                      | `src/constants.js`: `COUNTED_STATUS` (Booked), `PAID_ONLY_STATUS` (Declined), `VENDOR_BUDGET_CATEGORY`, `PAYMENT_DUE_WINDOW_DAYS`                                                                                                               |
| Amount parsing                    | `src/validators/common.js` `parseMoney` (`MONEY_PATTERN`, `MONEY_MAX`); `src/validators/payments.js`, `src/validators/invoices.js`                                                                                                              |
| Invoice arithmetic (pure)         | `src/utils/invoices.js`: `summarizeInvoice`, `lineAmount`, `invoiceNumberLabel`, `refundable`, `refundTooLarge`                                                                                                                                 |
| Invoice persistence and numbering | `src/models/invoices.js` (`findInvoiceIssuer`, `voidInvoice`, `deleteInvoice`, `findOpenInvoicesFor`); `src/models/packages.js`                                                                                                                 |
| "What if" budget                  | `src/validators/what-if.js` (`validateWhatIf`), `whatIfTotals` in `src/models/payments.js`, `src/controllers/what-if.js`                                                                                                                        |
| Display                           | `src/utils/format.js` (currency through `Intl.NumberFormat`, USD for every language)                                                                                                                                                            |
| Today                             | `weddingToday()` on a wedding's pages (its own zone, CLD-082), `todayIso()` in `APP_TIME_ZONE` across weddings ([dates-and-time-zones.md](dates-and-time-zones.md))                                                                             |
| Schema                            | `009_payments_contracts.sql`, `018_budget_categories.sql`, `038_invoices.sql`, `071_invoice_discount.sql`, `072_invoice_tax.sql`, `032_time_entries.sql`, `056_cost_codes.sql` (amounts are `NUMERIC(12,2)` with `CHECK` limits)                |

## 3. Current implementation and data flow

### Vendors and the budget

All vendor and budget figures come from `models/payments.js`, so the vendor page, budget, dashboards, planner cards, calendar and reminder emails always agree:

- **Booked** vendors count in full: committed = the larger of the contract total and the sum of its payments.
- **Researching / Contacted** count nothing; a contract total is shown as a quote.
- **Declined** count only payments already paid (as both committed and paid).
- Each vendor is worked out on its own, then summed: still owed = committed − paid, never below zero per vendor, so overpaying one vendor never hides money owed to another. Ordinary budget expenses count as committed and paid; an editor can add, edit (REQ-097) or delete one, and the figures follow at once.
- Remaining = budget limit − vendor commitments − expenses; it is not "owed". The page calls it "Left in budget" ("Disponible" / "Disponível" in the other languages, never a word like the "still owed" label), and every summary figure carries a one-line definition under it (QA-002, CLD-048).
- **Overdue and due soon** on the budget page (`findBudgetOverview`) add up exactly the payments `findPaymentsDue` lists for the same window: unpaid, dated payments of Booked vendors, overdue before today and due from today to today + `PAYMENT_DUE_WINDOW_DAYS`. Declined and unbooked vendors' payments are never due. **Planned in categories** is the sum of `budget_categories.planned`; with a budget limit, the page also shows how much is not planned yet, or how much more is planned than the budget.
- Every payment query is scoped by `wedding_id`, and adding one checks the vendor's wedding in the same statement (`INSERT … SELECT … FROM vendors WHERE id = $1 AND wedding_id = $2`), so a vendor or payment id from another wedding changes nothing (404). Contract links must be `https://` (`validators/payments.js`), are shown escaped, open in a new tab with `rel="noopener noreferrer"`, and are never fetched by the server.
- **Payment plan** (REQ-116): `POST /vendors/:id/payments/plan` schedules exactly what the contract still has unscheduled, as an optional deposit (a percentage of the whole contract, or an amount) and a final payment N days before the wedding (`splitContract`, whole cents; `createPaymentPlan`). The vendor is locked and the unscheduled amount is read under that lock, so a repeated submit finds nothing left and adds nothing. A final date already past becomes today; without a wedding date it has none. The two are ordinary payments afterwards: changing the contract total or the wedding date does not move them.
- **A file on a payment** (REQ-119, migration 080): `vendor_payments.file_id` points at one of the same vendor's files (receipt or invoice), checked in the validator and again in the INSERT or UPDATE. Deleting the file keeps the payment. It is a pointer only and changes no figure.
- Contracts count in the budget category mapped from the vendor's category (`VENDOR_BUDGET_CATEGORY`).
- "Today" (overdue, due within `PAYMENT_DUE_WINDOW_DAYS`, the date "Mark paid" records) is `weddingToday(req.wedding)` on a wedding's pages and `todayIso()` across weddings, never `new Date()` or `CURRENT_DATE`.
- **Becoming Booked has side effects.** A change that makes a vendor Booked (add, edit, status button, accepting a proposal at its amount) calls `addBookedVendorTasks`, which adds `BOOKED_VENDOR_TASKS` through `bookedVendorTasks` (`utils/vendor-tasks.js`), as the wedding's owner set them on Settings > Tasks for booked vendors (`users.vendor_task_prefs`, migration 069, CLD-051): each task can be off, reworded (`{name}` is the vendor's name) or on other days. The booker's own choices apply when they own the wedding, otherwise its first owner's (`findWeddingVendorTaskPrefs`), so an assistant or the couple booking in a planner's wedding gets the planner's version; missing or out-of-range choices fall back to the standard task (`vendorTaskSettings`). It runs in the same transaction as the vendor change (pass the client), so a vendor is never left Booked without its tasks, and it leaves out the deposit task when a payment to that vendor is already marked paid (`hasPaidVendorPayment`). It needs the vendor's previous status, so any new way of booking a vendor returns `previous_status` from its UPDATE and calls it too, inside its transaction. Each task is linked to its vendor (`checklist_tasks.vendor_id`, `vendor_task` = the `BOOKED_VENDOR_TASKS` key, migration 065), and a unique index on the pair means a vendor never gets the same task twice, even after a rename or a reworded task. Renaming a vendor on its edit form swaps the old name for the new one in its linked tasks (`renameVendorTasks`), in the same transaction; deleting the vendor keeps the tasks, unlinked.

Totals that are compared or summed stay `NUMERIC` inside SQL (`vendorMoneySql(..., { exact: true })`, `findMoneySummary`) and are cast to `float` only for display: adding floats in JavaScript can push 1000.01 + 500.10 over a 1500.11 budget.

### Spreadsheet downloads

`GET /budget/categories.csv` and `GET /budget/payments.csv` (REQ-117) are for everyone who sees the budget, never a vendor. The category file has the rows and figures of "Spending by category" (`findBudgetCategoryTotals`, `categoryRows`); the payment file lists every vendor payment (`findWeddingPayments`), including those of vendors that are not booked, which the status column tells apart. Amounts are plain decimals and dates are YYYY-MM-DD so a spreadsheet can use them; headings, suggested categories and statuses are in the reader's language. Cells that start like a formula are made safe by `utils/csv.js`, and responses are `private, no-store`.

### Money history

Every change to a budget limit, category plan, expense, vendor contract total or vendor payment (amount, due date, paid date) adds a row to `money_changes` (REQ-115, migration 078): the old and new value, who and when. The models that change a figure take an `actor` (`utils/actor.js` `actorOf(req)`), lock what they replace and call `recordMoneyChanges` in the same transaction, so a change and its history commit together; a figure saved unchanged records nothing. A new write to one of these columns must do the same. Names are copied, so the history survives a deleted vendor; rows go with the wedding. `/budget/history` and the vendor page show it to everyone who sees the budget, never to a vendor. It is a record only: no total is ever worked out from it. Not recorded: invoices (their own currency, readers and void rules), the figures a new wedding starts with from a lead or a trial, and anything from before migration 078.

### Invoices

Only in planner weddings; who sees and changes them is `invoicePermissions` ([authorization-and-tenancy.md](authorization-and-tenancy.md)), enforced by `requireInvoiceRight`. Every query is scoped by `wedding_id`; lines, installments and payments are reached through an invoice of that wedding.

- Totals, balances and overdue installments come only from `summarizeInvoice` (whole cents: 3 × 33.33 = 99.99). Payments net of refunds are applied to installments in due-date order; an installment past due and not fully covered is overdue; a voided invoice owes nothing.
- **Currency (CLD-035).** Each invoice has one currency (`invoices.currency`, ISO 4217, `INVOICE_CURRENCIES`), copied in `createInvoice` from the issuing planner's default (`users.invoice_currency`, Settings > Your business, US dollars by default; migration 070). Changing the default never changes an issued invoice. Every amount of an invoice is shown with `formatCurrency(amount, lang, invoice.currency)`: the page, list, print copy, receipts, the invoice email, the reminder digest and refusal messages. Amounts are never added up across currencies: the business view and the agency Team page ask `findPlannerInvoices` for the viewer's own currency only and say how many invoices in other currencies they left out (`countPlannerInvoicesNotIn`), and show every figure in that currency. Vendor payments, the budget, time rates and leads stay in US dollars (owner decision P3).
- **Discount (CLD-035).** An invoice has at most one discount (`invoices.discount_kind` `amount` or `percent`, `discount_value`; migration 071, `CHECK` keeps a percentage above 0 and up to 100). `summarizeInvoice` takes it off the lines' subtotal to give `total`, and returns `subtotal` and `discount` too: a percentage is worked out in whole cents and rounded half up, and a discount never makes the total negative. It comes off before any tax. The planner sets it, or empties it to take it off, with `POST /invoices/:id/discount` (`invoiceManager`, `validateDiscount`, `setInvoiceDiscount`); a void invoice keeps the one it had. The invoice page and print copy show Subtotal and Discount rows only when there is a discount; receipts, the email, the list and `/business` use the discounted total.
- **Tax (CLD-035).** A planner keeps named rates in their Library (`tax_rates`, account-owned, `MAX_TAX_RATES_PER_USER`, up to three decimals, above 0 and up to 100; `models/tax-rates.js`, `/library/tax-rates` on the `planner` chain). When a line is added, the rate is looked up by id among the issuing planner's own (`issuerOf`), never taken from the form, and its name and rate are copied onto the line (`invoice_lines.tax_name`, `tax_rate`, migration 072), so editing or deleting a rate never changes an invoice. `summarizeInvoice` shares the discount over the lines in proportion to their amounts (largest remainder, so the shares add up to the discount exactly), taxes what is left of each taxed line in whole cents rounded half up, and adds the taxes up per name and rate: `total` = subtotal − discount + tax, with `taxes` and `tax` returned too. The invoice page and print copy show each tax as its own row and the rate under each taxed line. Percentages show with `formatPercent`.
- Sending an invoice by email (`POST /invoices/:id/send`, `invoiceEmailLimiter`) goes through `sendInvoice` in `services/notifications.js`.
- Numbers come from `invoiceNumberLabel` (`INV-0007`, receipts `INV-0007-R2`). Invoices are issued in the name and number sequence of the wedding's planner owner (`findInvoiceIssuer`), even when an assistant writes them. Numbers run per planner (`users.next_invoice_number`) and receipt numbers per invoice (`invoices.next_receipt_no`, never reused). The issuer's name (business name, else display name) and email are copied onto the invoice when it is issued (`invoices.issuer_name`, `issuer_email`, migration 060, CLD-036), so a later rename, email change or account deletion does not change an invoice already sent.
- Every invoice has its own due date (`invoices.due_on`): the planner's pick, or `INVOICE_DUE_DAYS` (30) after the issue date when left empty, on create and on edit; never before the issue date. It applies to an invoice without installments: the invoice shows it and reminders list the balance as due that day (owner decision 2026-12-20). Installments keep their own dates.
- An invoice with payments is voided, never deleted; a void one only takes refunds, and a refund recorded on it by mistake can be deleted (nothing else on it changes). Every add or delete of a line, installment, payment or refund locks the invoice row (`FOR UPDATE`), so limits hold and nothing races a delete of the invoice (CLD-036). Deleting an item that is not on the invoice answers 404.
- A refund larger than what was paid and not yet refunded is refused (`refundTooLarge`, checked under the lock; the form says how much can be refunded). A refund the planner made in Stripe and recorded from the Connect webhook (CLD-033) is not refused: the money has already gone back. `summarizeInvoice` also gives `overpaid` (an open invoice paid beyond its total) and `overRefunded` (refunds beyond payments, for instance after a payment was deleted), which the invoice page flags.
- A receipt shows the balance as it stood after its own payment: `summarizeInvoice` over the payments with receipt numbers up to its own (lines are as they are today).
- Service packages are a planner's own; an invoice copies a package into a line, so editing a package changes no invoice.
- `/activity` hides `invoices.*` entries from people who cannot see invoices.

### Time and cost codes

`/time` is each planner's own hours (`models/time.js`). Amounts to bill come from `findTimeTotals`, in SQL `NUMERIC`, rounded to the cent per wedding:

- An entry logged with a cost code (REQ-095) is priced at the rate **copied onto the entry** when it was logged (`time_entries.cost_code_name`, `time_entries.rate`; `createTimeEntry` reads the code in the same statement). Editing or deleting the code never changes past entries or totals.
- An entry without a code is priced at the planner's hourly rate for that wedding (`time_rates`), as before; changing a code never touches it. Minutes with neither are left out of the amount and shown as "without a rate".
- Cost codes (`models/cost-codes.js`) are personal (`user_id`) or a company's (`agency_id`, written only by its administrator); a person picks from their own and their current company's. Leaving the company removes its codes from the picker, not from past entries.

### Business view

`/business` adds up a planner's invoices with `utils/business.js`, which only aggregates `summarizeInvoice` results in whole cents (`summarizeRevenue`, `overdueByWedding`):

- **Invoiced**: totals of invoices that are not void, in the month of `issued_on`.
- **Collected**: payments less refunds, in the month of `received_on` (each month is `summarizeInvoice(...).paid` over that month's payments, so the months add up to the invoice's paid figure). Payments on a voided invoice still count, since the money came in; a refund recorded on it takes them out.
- **Still owed**: the sum of positive balances (an overpaid invoice does not reduce what others owe). **Overdue**: `summarizeInvoice(...).overdue` summed.
- Months and years are those of the stored calendar dates, so no time zone moves them; the table shows `BUSINESS_MONTHS` months up to the current one (`todayIso()`).
- **Month dropdowns** (CLD-084): every month row of `/business` is a `<details>` dropdown whose details are rendered with the page (`?month=YYYY-MM` only opens one on load). The month's invoiced and collected come from the same `summarizeRevenue` row. "Hours logged, at the planners' rates" adds `findTimeTotalsByMonth` amounts (each already rounded to the cent in SQL) in whole cents; "collected per hour logged" is the month's collected cents × 60 ÷ logged minutes, rounded to the cent (`hoursAgainstBudget`). For an agency administrator the money figures are `summarizeRevenue` over the company planners' invoices, each invoice once by id (`uniqueById`), and each planner's own invoiced and collected is their own `summarizeRevenue` row. Hours are minutes, never money.
- Vendor payments and client installments are different money and are never added together: on the at-risk list a wedding shows overdue vendor payments as a count (from `findPlannerPaymentsDue`) and overdue installments as an amount.

## 4. Rules and invariants

1. Never sum or recompute money outside `models/payments.js` and `utils/invoices.js`. A new screen, email, export or report reuses them (`utils/business.js` only adds up their results, in cents).
2. Store amounts as `NUMERIC(12,2)` with database `CHECK`s; parse input only with `parseMoney` (non-negative, `MONEY_MAX`). Add in SQL `NUMERIC` or whole cents, never by adding JavaScript floats.
3. Day boundaries use `todayIso()`/`dayIso()`.
4. Financial multi-step writes run in one transaction with a row lock.
5. Records kept for billing (invoices with payments, time entries) are never deleted; a wedding holding them cannot be deleted.
6. Currency is USD everywhere (README "Known Issues"); taxes, discounts and other currencies are CLD-035.

## 5. Dependencies and consumers

Budget page, vendor page and compare page, dashboard, planner dashboard cards (`findCommittedByWedding`), payments due (`findPlannerPaymentsDue`), calendar (`models/calendar.js` uses `COUNTED_STATUS` for payment entries), reminder digests (`models/reminders.js`: same status rules as Payments due; installments of open invoices), invoice print and receipt views, accepted vendor proposals (`acceptProposal` can mark the vendor Booked at that amount, and declines that vendor's other open proposals).

## 6. Common mistakes

- `amounts.reduce((a, b) => a + b)` on floats, or summing `owed` across vendors before clamping per vendor.
- Counting a Researching vendor's contract total as committed.
- Using `new Date().toISOString().slice(0, 10)` (UTC) for "today".
- Deleting an invoice with payments, or reusing a receipt number.

## 7. Failure scenarios and recovery

- Overpayment and refunds above what was paid are not refused today (CLD-036); receipts show today's balance, not the balance after that payment.
- What-if keeps every total exact: a cost per guest is capped at `MAX_WHAT_IF_PER_GUEST` (100,000) and guests at `MAX_WHAT_IF_GUESTS` (10,000), so guests × cost in cents stays far below `Number.MAX_SAFE_INTEGER`; a cost per guest without a guest count is refused rather than ignored (CLD-014).
- Concurrent line/installment adds against delete-invoice can race (CLD-036).

## 8. Tests and verification

`tests/unit/invoices.test.js` (cents, ordering, void, numbering), `tests/integration/payments.test.js` (status rules, cross-wedding forgery, budget figures), `tests/integration/invoices.test.js` (permissions, void, refunds, numbering per planner), `tests/integration/budget-categories.test.js`, `tests/integration/budget-what-if.test.js`, `tests/unit/what-if.test.js`, `tests/integration/reminders.test.js`, `tests/unit/business.test.js` and `tests/integration/business.test.js` (business view totals, voids, refunds, month boundaries). Cover zero, one-cent, `MONEY_MAX`, refunds, voids, partial payments and consistency between budget, vendor page and dashboards.

## 9. Related documentation

README "Money rules (contracts and payments)" · [billing-and-entitlements.md](billing-and-entitlements.md) · [integrations-and-notifications.md](integrations-and-notifications.md)
