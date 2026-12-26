import { NOTIFY_KINDS, REMINDER_KINDS } from '../constants.js';
import { vendorTaskSettings } from './vendor-tasks.js';

/**
 * What already runs by itself for a planner without a rule of theirs (REQ-104), for the list on the
 * Automations page: the booked-vendor tasks, the template new client weddings start from, the
 * reminder summary and the event emails. Read only: each links to the page where it is changed.
 * @param {(key: string, vars?: object) => string} t
 * @param {{reminderEmails: boolean, reminderDays: number, reminderFrequency: string, reminderKinds: string[], notifyKinds: string[], rsvpEmailMode: string}} user - The session user.
 * @param {{vendorTaskPrefs?: object|null, defaultTemplateName?: string|null, isVendor?: boolean}} [context]
 *   vendorTaskPrefs: users.vendor_task_prefs; isVendor: the open wedding is one they are a vendor
 *   in, where Settings has no booked-vendor tasks card to link to.
 * @returns {Array<{id: string, name: string, on: boolean, detail: string, href: string|null}>}
 */
const builtInAutomations = (t, user, { vendorTaskPrefs = null, defaultTemplateName = null, isVendor = false } = {}) => {
    const detail = (id, on, vars) => t(`automationBuiltin.${id}.${on ? 'on' : 'off'}`, vars);

    const tasks = vendorTaskSettings(vendorTaskPrefs).filter((task) => task.on);
    const reminders = REMINDER_KINDS.filter((kind) => user.reminderKinds.includes(kind));
    const emails = NOTIFY_KINDS.filter((kind) => user.notifyKinds.includes(kind));
    const emailLabel = (kind) =>
        t(kind === 'rsvps' ? `automationBuiltin.email.rsvps.${user.rsvpEmailMode}` : `automationBuiltin.email.${kind}`);

    const vendorTasksOn = tasks.length > 0;
    const templateOn = Boolean(defaultTemplateName);
    const remindersOn = user.reminderEmails && reminders.length > 0;
    const emailsOn = emails.length > 0;
    return [
        {
            id: 'vendorTasks',
            name: t('vendorTaskPrefs.cardTitle'),
            on: vendorTasksOn,
            detail: detail('vendorTasks', vendorTasksOn, {
                tasks: tasks.map((task) => t(`vendorTaskPrefs.task.${task.key}`)).join(', ')
            }),
            href: isVendor ? null : '/settings#card-vendorTasks'
        },
        {
            id: 'template',
            name: t('automationBuiltin.template.name'),
            on: templateOn,
            detail: detail('template', templateOn, { name: defaultTemplateName }),
            href: '/templates#wedding-templates-heading'
        },
        {
            id: 'reminders',
            name: t('settings.reminders'),
            on: remindersOn,
            detail: detail('reminders', remindersOn, {
                frequency: t(`reminderFrequency.${user.reminderFrequency}`),
                days: t(user.reminderDays === 1 ? 'settings.reminderDaysOne' : 'settings.reminderDays', {
                    days: user.reminderDays
                }),
                kinds: reminders.map((kind) => t(`reminders.${kind}`)).join(', ')
            }),
            href: '/settings#reminders-heading'
        },
        {
            id: 'emails',
            name: t('notify.cardTitle'),
            on: emailsOn,
            detail: detail('emails', emailsOn, { kinds: emails.map(emailLabel).join(', ') }),
            href: '/settings#notifications-heading'
        }
    ];
};

export { builtInAutomations };
