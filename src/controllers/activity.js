import { ACTIVITY_PAGE_SIZE, ACTIVITY_SECTIONS } from '../constants.js';
import { findActivity } from '../models/activity.js';

/** GET /activity: the wedding's changes, newest first, a page at a time (?before=). */
const showActivity = async (req, res) => {
    const before =
        typeof req.query.before === 'string' && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null;
    const { entries, nextBefore } = await findActivity(req.wedding.id, { before, limit: ACTIVITY_PAGE_SIZE });
    // Grouped by day for the page.
    const days = [];
    for (const entry of entries) {
        const row = { ...entry, sectionKey: ACTIVITY_SECTIONS[entry.key.split('.')[0]] };
        if (days.at(-1)?.day === entry.day) days.at(-1).entries.push(row);
        else days.push({ day: entry.day, entries: [row] });
    }
    res.render('activity', {
        title: req.t('activity.title'),
        days,
        olderHref: nextBefore ? `/activity?${new URLSearchParams({ before: nextBefore })}` : null,
        isOlderPage: before !== null
    });
};

export { showActivity };
