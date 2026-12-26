import { AUTOMATION_STARTERS } from '../constants.js';

/**
 * The ready-made automations a planner can still turn on (REQ-102), in their language. One whose
 * vendor category already starts a rule of theirs is left out, on or off, so nobody is offered a
 * second rule for the same thing.
 * @param {(key: string) => string} t
 * @param {Array<{trigger: string, filter_value: string|null}>} automations - The planner's own.
 * @returns {Array<{id: string, name: string, category: string, items: Array<{text: string, category: string, daysBefore: number}>}>}
 */
const availableStarters = (t, automations) => {
    const taken = new Set(
        automations.filter((rule) => rule.trigger === 'vendor_booked').map((rule) => rule.filter_value)
    );
    return AUTOMATION_STARTERS.filter(({ category }) => !taken.has(category)).map(({ id, category, tasks }) => ({
        id,
        category,
        name: t(`automationStarter.${id}.name`),
        items: tasks.map((task) => ({
            text: t(`automationStarter.${id}.${task.key}`),
            category: task.category,
            daysBefore: task.daysBefore
        }))
    }));
};

export { availableStarters };
