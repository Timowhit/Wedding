import { BOOKED_VENDOR_TASKS, VENDOR_TASK_DAYS_MAX, VENDOR_TASK_TEXT_MAX } from '../constants.js';
import { checkText, collectErrors, readText } from './common.js';

const WHOLE_DAYS = /^\d{1,3}$/;

/**
 * The booked-vendor tasks form (CLD-051): for each standard task (BOOKED_VENDOR_TASKS), a box
 * (`task_<key>_on`), its own wording (`task_<key>_text`, empty = the standard wording, may hold
 * {name}) and its days (`task_<key>_days`, empty = the standard days).
 * @param {object} [body] - req.body
 * @returns {{values: object, data: object, errors: Array<{field: string, key: string, vars?: object}>}}
 *   values: what was typed, per key; data: `{ <key>: { on, text, days } }`, text and days null for
 *   the standard ones.
 */
const validateVendorTaskPrefs = (body = {}) => {
    const { errors, fail } = collectErrors();
    const values = {};
    const data = {};
    for (const { key } of BOOKED_VENDOR_TASKS) {
        const on = body[`task_${key}_on`] === 'on';
        const text = readText(body[`task_${key}_text`]);
        const days = readText(body[`task_${key}_days`]);
        values[key] = { on, text, days };
        checkText(fail, `task_${key}_text`, text, { max: VENDOR_TASK_TEXT_MAX });
        const dayCount = Number(days);
        if (days !== '' && (!WHOLE_DAYS.test(days) || dayCount > VENDOR_TASK_DAYS_MAX)) {
            fail(`task_${key}_days`, 'vendorTaskPrefs.days', { max: VENDOR_TASK_DAYS_MAX });
        }
        data[key] = { on, text: text || null, days: days === '' ? null : dayCount };
    }
    return { values, data, errors };
};

export { validateVendorTaskPrefs };
