import { ACTIVITY_PAGE_SIZE, ACTIVITY_SECTIONS, ACTIVITY_SETTINGS_KEYS } from '../constants.js';
import { DEFAULT_LANGUAGE, DICTIONARIES } from '../i18n/index.js';
import { canBrowseEmailLog, invoicePermissions } from '../middleware/wedding.js';
import { findActivity } from '../models/activity.js';
import { readActivityCursor } from '../validators/activity.js';
import { activityWording, readerVars } from '../utils/activity-wording.js';
import { weddingTimeZone } from '../utils/today.js';

/** Entries outlive the code: a message or section removed since is shown as a plain change. */
const FALLBACK_SECTION = 'activity.otherSection';
const FALLBACK_MESSAGE = 'activity.changed';
const isKnownMessage = (key) => key in DICTIONARIES[DEFAULT_LANGUAGE];

/** GET /activity: the wedding's changes, newest first, a page at a time (?before=). */
const showActivity = async (req, res) => {
    const before = readActivityCursor(req.query.before);
    // Invoices are for the planner side and the couple: others see the rest of the log. They are
    // left out by the query, not after it, so every page is full and "Older" is never a dead end.
    const { entries, nextBefore } = await findActivity(req.wedding.id, {
        before,
        limit: ACTIVITY_PAGE_SIZE,
        timeZone: weddingTimeZone(req.wedding),
        hiddenSections: invoicePermissions(req.wedding).canView ? [] : ['invoices']
    });
    // Grouped by day for the page.
    const days = [];
    for (const entry of entries) {
        const row = {
            ...entry,
            vars: readerVars(entry.vars, req.t),
            sectionKey:
                ACTIVITY_SECTIONS[entry.key.split('.')[0]] ?? ACTIVITY_SETTINGS_KEYS[entry.key] ?? FALLBACK_SECTION,
            messageKey: isKnownMessage(entry.key)
                ? activityWording(entry.key, entry.vars, DICTIONARIES[DEFAULT_LANGUAGE])
                : FALLBACK_MESSAGE
        };
        if (days.at(-1)?.day === entry.day) days.at(-1).entries.push(row);
        else days.push({ day: entry.day, entries: [row] });
    }
    res.render('activity', {
        title: req.t('activity.title'),
        days,
        olderHref: nextBefore ? `/activity?${new URLSearchParams({ before: nextBefore })}` : null,
        isOlderPage: before !== null,
        canBrowseEmails: canBrowseEmailLog(req.wedding)
    });
};

export { showActivity };
