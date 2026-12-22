import { BOOKED_VENDOR_TASKS, VENDOR_TASK_CATEGORY, VENDOR_TASK_DAYS_MAX, VENDOR_TASK_TEXT_MAX } from '../constants.js';
import { dueDateFrom } from '../validators/templates.js';

/**
 * A person's version of the booked-vendor tasks (CLD-051): each standard task with whether it is
 * on, its own wording (null = the standard wording in the booker's language) and its days, read
 * from users.vendor_task_prefs. Anything missing or out of range falls back to the standard task.
 * @param {object|null} [prefs] - users.vendor_task_prefs.
 * @returns {Array<{key: string, on: boolean, text: string|null, days: number, afterBooking: boolean, priority: string}>}
 */
const vendorTaskSettings = (prefs) =>
    BOOKED_VENDOR_TASKS.map(({ key, daysBefore, daysAfterBooking, priority }) => {
        const own = prefs && typeof prefs[key] === 'object' && prefs[key] !== null ? prefs[key] : {};
        const afterBooking = daysAfterBooking !== undefined;
        const standardDays = afterBooking ? daysAfterBooking : daysBefore;
        const days =
            Number.isInteger(own.days) && own.days >= 0 && own.days <= VENDOR_TASK_DAYS_MAX ? own.days : standardDays;
        const text =
            typeof own.text === 'string' && own.text.trim() && own.text.length <= VENDOR_TASK_TEXT_MAX
                ? own.text.trim()
                : null;
        return { key, on: own.on !== false, text, days, afterBooking, priority };
    });

/** Puts the vendor's name where a person's own wording says {name}. */
const fillName = (text, name) => text.replaceAll('{name}', name);

/**
 * The checklist tasks for a vendor that was just booked: pay the deposit, make the final payment
 * and confirm their arrival time (BOOKED_VENDOR_TASKS). Dates count back from the wedding day,
 * and never fall before today (a late booking gets tasks due now, not already overdue) or after
 * the wedding day. Without a wedding date only the deposit gets a date. A wedding that is already
 * over gets no tasks, and a vendor already paid (depositPaid) gets no deposit task.
 * @param {{id?: string, name: string, category: string|null}} vendor - With an id, each task is
 *   linked to it (CLD-051).
 * @param {{weddingIso: string|null, today: string, t: (key: string, vars?: object) => string, depositPaid?: boolean, prefs?: object|null}} context
 *   weddingIso and today as YYYY-MM-DD (todayIso()); t translates in the language of the person
 *   booking, since the tasks are stored as text; depositPaid: a payment to this vendor is
 *   already marked paid; prefs: the wedding owner's own version (vendorTaskSettings), which can
 *   turn tasks off and change their wording and days.
 * @returns {Array<{text: string, category: string, dueDate: string|null, priority: string, vendorId?: string, vendorTask?: string}>}
 */
const bookedVendorTasks = (vendor, { weddingIso, today, t, depositPaid = false, prefs = null }) => {
    if (weddingIso && weddingIso < today) return [];
    const category = VENDOR_TASK_CATEGORY[vendor.category] ?? 'Other';
    const clamp = (due) => {
        if (!due) return null;
        if (due < today) return today;
        return weddingIso && due > weddingIso ? weddingIso : due;
    };
    const wanted = vendorTaskSettings(prefs).filter(({ key, on }) => on && !(depositPaid && key === 'deposit'));
    return wanted.map(({ key, text, days, afterBooking, priority }) => ({
        text: text ? fillName(text, vendor.name) : t(`vendorTasks.${key}`, { name: vendor.name }),
        category,
        dueDate: clamp(afterBooking ? dueDateFrom(today, -days) : dueDateFrom(weddingIso, days)),
        priority,
        ...(vendor.id ? { vendorId: vendor.id, vendorTask: key } : {})
    }));
};

export { bookedVendorTasks, vendorTaskSettings };
