import { BUDGET_CATEGORIES } from '../constants.js';

/** A suggested category is shown in the reader's language; one the wedding typed, as typed. */
const planName = (t, name) => (BUDGET_CATEGORIES.includes(name) ? t(`budgetCategory.${name}`) : name);

/**
 * One row of the money history as the sentence people read: "Deposit, Bloom Florist: changed from
 * $500.00 to $600.00".
 * @param {(key: string, vars?: object) => string} t
 * @param {{formatCurrency: (amount: number) => string, formatDate: (day: string) => string}} format - The page's formatters.
 * @param {object} change - From findMoneyChanges.
 * @returns {{subjectKey: string, text: string}}
 */
const describeMoneyChange = (t, { formatCurrency, formatDate }, change) => {
    const { subject, field, name, vendor_name: vendor } = change;
    const isAmount = field === 'amount';
    const show = (amount, day) => {
        if (isAmount) return amount === null ? null : formatCurrency(amount);
        return day === null ? null : formatDate(day);
    };
    const from = show(change.old_amount, change.old_date);
    const to = show(change.new_amount, change.new_date);
    const what = [
        subject === 'category_plan' ? planName(t, name) : name,
        vendor,
        isAmount ? null : t(`moneyHistory.field.${field}`)
    ]
        .filter(Boolean)
        .join(', ');
    const outcome =
        from === null
            ? t('moneyHistory.set', { to })
            : to === null
              ? t('moneyHistory.removed', { from })
              : t('moneyHistory.changed', { from, to });
    return {
        subjectKey: `moneyHistory.subject.${subject}`,
        text: what ? t('moneyHistory.line', { what, change: outcome }) : outcome
    };
};

export { describeMoneyChange };
