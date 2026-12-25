/**
 * Invoice arithmetic, kept pure so the invoice page, the printable copies and the reminder emails
 * all agree. Amounts arrive as NUMERIC strings from PostgreSQL and are added in whole cents, so
 * 3 × 33.33 is 99.99 and not 99.98999.
 */

const CENTS = 100;
// A percentage is held in hundredths (12.5% is 1250), so the discount is whole-number arithmetic.
const PERCENT_SCALE = 100 * 100;
// A tax rate is held in thousandths of a percent (8.875% is 8875), so tax is whole-number arithmetic.
const RATE_DIGITS = 1000;
const RATE_SCALE = 100 * RATE_DIGITS;
const NUMBER_DIGITS = 4;

const toCents = (value) => Math.round(Number(value) * CENTS);
const toAmount = (cents) => cents / CENTS;
const lineCents = (line) => Math.round(Number(line.quantity) * toCents(line.unit_price));

/**
 * What one invoice line comes to (quantity × price of one), rounded to the cent.
 * @param {{quantity: string|number, unit_price: string|number}} line
 * @returns {number}
 */
const lineAmount = (line) => toAmount(lineCents(line));

/**
 * The discount in cents on a subtotal: an amount, or a percentage rounded half up to the cent.
 * Never more than the subtotal, so a total is never below zero.
 */
const discountCents = (subtotal, kind, value) => {
    if (!kind || value === null || value === undefined || subtotal <= 0) return 0;
    const cents =
        kind === 'percent'
            ? Math.round((subtotal * Math.round(Number(value) * CENTS)) / PERCENT_SCALE)
            : toCents(value);
    return Math.min(Math.max(cents, 0), subtotal);
};

/**
 * Shares a discount out over the lines in proportion to their amounts, in whole cents that add up
 * to the discount exactly (largest remainder; ties go to the earlier line). BigInt keeps the
 * products exact for any amount the database can hold.
 */
const shareDiscount = (amounts, discount, subtotal) => {
    if (discount === 0 || subtotal === 0) return amounts.map(() => 0);
    const total = BigInt(subtotal);
    const parts = amounts.map((amount, index) => {
        const product = BigInt(discount) * BigInt(amount);
        return { index, share: Number(product / total), remainder: product % total };
    });
    let left = discount - parts.reduce((sum, part) => sum + part.share, 0);
    [...parts]
        .sort((a, b) => (b.remainder > a.remainder ? 1 : b.remainder < a.remainder ? -1 : a.index - b.index))
        .forEach((part) => {
            if (left > 0) {
                part.share += 1;
                left -= 1;
            }
        });
    return parts.map((part) => part.share);
};

/**
 * Tax on each line's amount after its share of the discount, rounded half up to the cent, added up
 * per tax (name and rate) in the order the taxes first appear.
 */
const lineTaxes = (lines, amounts, shares) => {
    const taxes = new Map();
    lines.forEach((line, index) => {
        if (!line.tax_name || line.tax_rate === null || line.tax_rate === undefined) return;
        const base = amounts[index] - shares[index];
        const cents = Math.round((base * Math.round(Number(line.tax_rate) * RATE_DIGITS)) / RATE_SCALE);
        const key = `${line.tax_name}\u0000${Number(line.tax_rate)}`;
        const tax = taxes.get(key) ?? { name: line.tax_name, rate: Number(line.tax_rate), cents: 0 };
        tax.cents += cents;
        taxes.set(key, tax);
    });
    return [...taxes.values()];
};

const paidCents = (payments) =>
    payments.reduce((sum, payment) => sum + (payment.kind === 'refund' ? -1 : 1) * toCents(payment.amount), 0);

/**
 * What can still be refunded on an invoice: payments received less refunds already given.
 * @param {Array<{kind: 'payment'|'refund', amount: string|number}>} payments
 * @returns {number} Never below zero.
 */
const refundable = (payments) => toAmount(Math.max(paidCents(payments), 0));

/**
 * Whether a refund is more than what was paid and not yet refunded (compared in whole cents).
 * @param {Array<{kind: 'payment'|'refund', amount: string|number}>} payments
 * @param {string|number} amount
 * @returns {boolean}
 */
const refundTooLarge = (payments, amount) => toCents(amount) > Math.max(paidCents(payments), 0);

/**
 * Totals for an invoice and the state of each installment. Payments (net of refunds) are applied
 * to installments in due-date order, so the earliest is settled first; an installment past its
 * due date that is not fully covered is overdue. A voided invoice owes nothing. The invoice's one
 * discount (CLD-035) comes off the subtotal of its lines, then each line's tax is added on what is
 * left of that line (its share of the discount taken off), to give the total.
 * @param {{lines: Array<{quantity: string|number, unit_price: string|number, tax_name?: string|null, tax_rate?: string|number|null}>, discount_kind?: 'amount'|'percent'|null, discount_value?: string|number|null, installments: Array<{id: string, amount: string|number, due_on: string|Date, position?: number}>, payments: Array<{kind: 'payment'|'refund', amount: string|number}>, voided: boolean}} invoice
 * @param {string} today - YYYY-MM-DD (todayIso()).
 * @returns {{subtotal: number, discount: number, taxes: Array<{name: string, rate: number, amount: number}>, tax: number, total: number, paid: number, balance: number, overpaid: number, overRefunded: number, scheduled: number, unscheduled: number, overdue: number, nextDue: Object|null, schedule: Array<Object>}}
 *   overpaid: how much more than the total an open invoice was paid; overRefunded: how much more was
 *   refunded than paid. Both 0 when nothing is wrong, so the invoice page can flag them.
 *   Each schedule item is the installment plus `status` ('paid'|'overdue'|'upcoming'|'void'), `owed` and `partlyPaid`.
 */
const summarizeInvoice = ({ lines, installments, payments, voided, discount_kind, discount_value }, today) => {
    const amounts = lines.map(lineCents);
    const subtotal = amounts.reduce((sum, amount) => sum + amount, 0);
    const discount = discountCents(subtotal, discount_kind, discount_value);
    const taxes = lineTaxes(lines, amounts, shareDiscount(amounts, discount, subtotal));
    const tax = taxes.reduce((sum, item) => sum + item.cents, 0);
    const total = subtotal - discount + tax;
    const paid = paidCents(payments);
    const isoDate = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value));

    let left = Math.max(paid, 0);
    let overdue = 0;
    const schedule = [...installments]
        .sort((a, b) => isoDate(a.due_on).localeCompare(isoDate(b.due_on)) || (a.position ?? 0) - (b.position ?? 0))
        .map((installment) => {
            const amount = toCents(installment.amount);
            const applied = Math.min(amount, left);
            left -= applied;
            const owed = voided ? 0 : amount - applied;
            let status = 'upcoming';
            if (voided) status = 'void';
            else if (owed === 0) status = 'paid';
            else if (isoDate(installment.due_on) < today) status = 'overdue';
            if (status === 'overdue') overdue += owed;
            return { ...installment, status, owed: toAmount(owed), partlyPaid: applied > 0 && owed > 0 };
        });
    const scheduled = installments.reduce((sum, installment) => sum + toCents(installment.amount), 0);

    return {
        subtotal: toAmount(subtotal),
        discount: toAmount(discount),
        taxes: taxes.map(({ name, rate, cents }) => ({ name, rate, amount: toAmount(cents) })),
        tax: toAmount(tax),
        total: toAmount(total),
        paid: toAmount(paid),
        balance: voided ? 0 : toAmount(total - paid),
        overpaid: voided || paid <= total ? 0 : toAmount(paid - total),
        overRefunded: paid < 0 ? toAmount(-paid) : 0,
        scheduled: toAmount(scheduled),
        unscheduled: toAmount(total - scheduled),
        overdue: toAmount(overdue),
        nextDue: schedule.find((item) => item.status === 'overdue' || item.status === 'upcoming') ?? null,
        schedule
    };
};

/**
 * An amount in whole cents, as Stripe takes it.
 * @param {number|string} amount
 * @returns {number}
 */
const amountToCents = (amount) => toCents(amount);

/**
 * What a couple can pay online now (CLD-033): the next installment still owed, or the balance when
 * there is no schedule left to follow. Nothing on a void invoice or one already paid.
 * @param {{balance: number, nextDue: {owed: number}|null}} summary - From summarizeInvoice.
 * @param {boolean} voided
 * @returns {number} In the invoice's currency; 0 means nothing to pay.
 */
const amountDueNow = (summary, voided) => {
    if (voided || summary.balance <= 0) return 0;
    return toAmount(Math.min(toCents(summary.nextDue?.owed ?? summary.balance), toCents(summary.balance)));
};

/**
 * How an invoice (and one of its receipts) is numbered on screen and on paper.
 * @param {number} number - The planner's invoice number.
 * @param {number} [receipt] - The payment's number within the invoice, for a receipt.
 * @returns {string} e.g. INV-0007, or INV-0007-R2.
 */
const invoiceNumberLabel = (number, receipt) =>
    `INV-${String(number).padStart(NUMBER_DIGITS, '0')}${receipt ? `-R${receipt}` : ''}`;

export { summarizeInvoice, amountDueNow, amountToCents, lineAmount, invoiceNumberLabel, refundable, refundTooLarge };
