import { BOOKED_VENDOR_TASKS, VENDOR_TASK_CATEGORY } from '../constants.js';
import { dueDateFrom } from '../validators/templates.js';

/**
 * The checklist tasks for a vendor that was just booked: pay the deposit, make the final payment
 * and confirm their arrival time (BOOKED_VENDOR_TASKS). Dates count back from the wedding day,
 * and never fall before today (a late booking gets tasks due now, not already overdue) or after
 * the wedding day. Without a wedding date only the deposit gets a date. A wedding that is already
 * over gets no tasks, and a vendor already paid (depositPaid) gets no deposit task.
 * @param {{id?: string, name: string, category: string|null}} vendor - With an id, each task is
 *   linked to it (CLD-051).
 * @param {{weddingIso: string|null, today: string, t: (key: string, vars?: object) => string, depositPaid?: boolean}} context
 *   weddingIso and today as YYYY-MM-DD (todayIso()); t translates in the language of the person
 *   booking, since the tasks are stored as text; depositPaid: a payment to this vendor is
 *   already marked paid.
 * @returns {Array<{text: string, category: string, dueDate: string|null, priority: string, vendorId?: string, vendorTask?: string}>}
 */
const bookedVendorTasks = (vendor, { weddingIso, today, t, depositPaid = false }) => {
    if (weddingIso && weddingIso < today) return [];
    const category = VENDOR_TASK_CATEGORY[vendor.category] ?? 'Other';
    const clamp = (due) => {
        if (!due) return null;
        if (due < today) return today;
        return weddingIso && due > weddingIso ? weddingIso : due;
    };
    const wanted = BOOKED_VENDOR_TASKS.filter(({ key }) => !(depositPaid && key === 'deposit'));
    return wanted.map(({ key, daysBefore, daysAfterBooking, priority }) => ({
        text: t(`vendorTasks.${key}`, { name: vendor.name }),
        category,
        dueDate: clamp(
            daysAfterBooking === undefined ? dueDateFrom(weddingIso, daysBefore) : dueDateFrom(today, -daysAfterBooking)
        ),
        priority,
        ...(vendor.id ? { vendorId: vendor.id, vendorTask: key } : {})
    }));
};

export { bookedVendorTasks };
