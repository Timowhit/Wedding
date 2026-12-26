import { AUTOMATION_TEXT_MAX } from '../constants.js';

/**
 * The name an automation gets when the planner leaves it empty (REQ-105): what starts it and the
 * template it adds, for example "Photographer: Photo tasks". The form's script (app.js) shows the
 * same name while they choose, built from the same translation.
 * @param {(key: string, vars?: object) => string} t
 * @param {{trigger: string, filterValue: string|null, templateName: string}} rule
 * @returns {string} At most AUTOMATION_TEXT_MAX characters.
 */
const suggestedAutomationName = (t, { trigger, filterValue, templateName }) => {
    let what = filterValue || t(`automationTrigger.${trigger}`);
    if (trigger === 'vendor_booked' && filterValue) what = t(`vendorCategory.${filterValue}`);
    return t('automations.suggestedName', { what, template: templateName }).slice(0, AUTOMATION_TEXT_MAX).trim();
};

export { suggestedAutomationName };
