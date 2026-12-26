import { AUTOMATION_TEXT_MAX, AUTOMATION_TRIGGERS, VENDOR_CATEGORIES } from '../constants.js';
import { checkText, collectErrors, readChoice, readText } from './common.js';

/**
 * An automation: an optional name (null when left empty; the controller then suggests one), what
 * starts it, an optional filter for that trigger (a vendor category, or text the decision's title
 * contains) and the checklist template whose tasks it adds.
 * @param {object} [body] - req.body
 * @param {string[]} [templateIds] - The planner's own checklist templates.
 * @returns {{values: {name: string, trigger: string, category: string, title_contains: string, template_id: string}, data: {name: string|null, trigger: string|null, filterValue: string|null, templateId: string|null}, errors: Array}}
 */
const validateAutomation = (body = {}, templateIds = []) => {
    const values = {
        name: readText(body.name),
        trigger: readText(body.trigger),
        category: readText(body.category),
        title_contains: readText(body.title_contains),
        template_id: readText(body.template_id)
    };
    const { errors, fail } = collectErrors();
    checkText(fail, 'name', values.name, { max: AUTOMATION_TEXT_MAX });
    const trigger = readChoice(values.trigger, AUTOMATION_TRIGGERS);
    if (!trigger) fail('trigger', 'validation.choice');

    // Only the filter of the chosen trigger counts; the other field is ignored.
    let filterValue = null;
    if (trigger === 'vendor_booked' && values.category) {
        filterValue = readChoice(values.category, VENDOR_CATEGORIES);
        if (!filterValue) fail('category', 'validation.choice');
    }
    if (trigger === 'decision_approved' && values.title_contains) {
        if (checkText(fail, 'title_contains', values.title_contains, { max: AUTOMATION_TEXT_MAX }))
            filterValue = values.title_contains;
    }

    const templateId = readChoice(values.template_id, templateIds);
    if (!templateId) fail('template_id', values.template_id ? 'validation.choice' : 'automations.templateRequired');
    return { values, data: { name: values.name || null, trigger, filterValue, templateId }, errors };
};

export { validateAutomation };
