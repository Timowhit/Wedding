import { EXAMPLE_TASKS } from '../constants.js';
import { daysBefore, dueDateFrom } from '../validators/templates.js';

// The first example task is due this many days before the wedding, the next ones a fortnight later each.
const FIRST_TASK_DAYS_BEFORE = 160;
const TASK_SPACING_DAYS = 14;

/**
 * The example tasks with due dates counted back from the wedding day (REQ-100). When the wedding
 * is closer than the first task's lead time, the same steps are squeezed into the days left, so
 * no task starts out overdue. Without a date, or once the wedding is over, tasks have no dates.
 * @param {(key: string) => string} t - Translates into the language of the person adding them,
 *   since the tasks are stored as text.
 * @param {string|null} weddingIso - YYYY-MM-DD
 * @param {string} today - YYYY-MM-DD where the wedding is (weddingToday).
 * @returns {Array<{text: string, category: string, dueDate: string|null}>}
 */
const exampleTasks = (t, weddingIso, today) => {
    const daysLeft = daysBefore(weddingIso, today);
    const dated = daysLeft !== null && daysLeft >= 0;
    const scale = dated ? Math.min(1, daysLeft / FIRST_TASK_DAYS_BEFORE) : 0;
    return EXAMPLE_TASKS.map(({ key, category }, i) => ({
        text: t(key),
        category,
        dueDate: dated
            ? dueDateFrom(weddingIso, Math.floor((FIRST_TASK_DAYS_BEFORE - i * TASK_SPACING_DAYS) * scale))
            : null
    }));
};

export { exampleTasks };
