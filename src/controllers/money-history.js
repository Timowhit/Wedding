import { ACTIVITY_PAGE_SIZE } from '../constants.js';
import { findMoneyChanges } from '../models/money-changes.js';
import { describeMoneyChange } from '../utils/money-changes.js';
import { weddingTimeZone } from '../utils/today.js';
import { readActivityCursor } from '../validators/activity.js';

/**
 * GET /budget/history: every budget, contract and payment figure changed in the wedding, newest
 * first, a page at a time (?before=). For everyone who sees the budget; never a vendor.
 */
const showMoneyHistory = async (req, res) => {
    const before = readActivityCursor(req.query.before);
    const { changes, nextBefore } = await findMoneyChanges(req.wedding.id, {
        before,
        limit: ACTIVITY_PAGE_SIZE,
        timeZone: weddingTimeZone(req.wedding)
    });
    const days = [];
    for (const change of changes) {
        const row = { ...change, ...describeMoneyChange(req.t, res.locals, change) };
        if (days.at(-1)?.day === change.day) days.at(-1).changes.push(row);
        else days.push({ day: change.day, changes: [row] });
    }
    res.render('money-history', {
        title: req.t('moneyHistory.title'),
        days,
        olderHref: nextBefore ? `/budget/history?${new URLSearchParams({ before: nextBefore })}` : null,
        isOlderPage: before !== null
    });
};

export { showMoneyHistory };
