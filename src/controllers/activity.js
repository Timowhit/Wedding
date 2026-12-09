import { ACTIVITY_PAGE_SIZE, ACTIVITY_SECTIONS } from '../constants.js';
import { DEFAULT_LANGUAGE, DICTIONARIES } from '../i18n/index.js';
import { invoicePermissions } from '../middleware/wedding.js';
import { findActivity } from '../models/activity.js';
import { readActivityCursor } from '../validators/activity.js';
import { weddingTimeZone } from '../utils/today.js';

/** Entries outlive the code: a message or section removed since is shown as a plain change. */
const FALLBACK_SECTION = 'activity.otherSection';
const FALLBACK_MESSAGE = 'activity.changed';
const isKnownMessage = (key) => key in DICTIONARIES[DEFAULT_LANGUAGE];

/** GET /activity: the wedding's changes, newest first, a page at a time (?before=). */
const showActivity = async (req, res) => {
    const before = readActivityCursor(req.query.before);
    const { entries, nextBefore } = await findActivity(req.wedding.id, {
        before,
        limit: ACTIVITY_PAGE_SIZE,
        timeZone: weddingTimeZone(req.wedding)
    });
    // Grouped by day for the page.
    const days = [];
    // Invoices are for the planner side and the couple: others see the rest of the log.
    const hidden = invoicePermissions(req.wedding).canView ? [] : ['invoices'];
    for (const entry of entries.filter((e) => !hidden.includes(e.key.split('.')[0]))) {
        const row = {
            ...entry,
            sectionKey: ACTIVITY_SECTIONS[entry.key.split('.')[0]] ?? FALLBACK_SECTION,
            messageKey: isKnownMessage(entry.key) ? entry.key : FALLBACK_MESSAGE
        };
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
