import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NOTIFY_KINDS, REMINDER_KINDS } from '../../src/constants.js';
import { translate } from '../../src/i18n/index.js';
import { builtInAutomations } from '../../src/utils/built-in-automations.js';

// REQ-104: what already runs by itself, as the Automations page lists it.

const t = (key, vars) => translate('en', key, vars);
const USER = Object.freeze({
    reminderEmails: true,
    reminderDays: 7,
    reminderFrequency: 'daily',
    reminderKinds: [...REMINDER_KINDS],
    notifyKinds: [...NOTIFY_KINDS],
    rsvpEmailMode: 'each'
});
const list = (user = {}, context = {}, translator = t) =>
    Object.fromEntries(
        builtInAutomations(translator, { ...USER, ...user }, context).map(({ id, ...rest }) => [id, rest])
    );

describe('builtInAutomations (REQ-104)', () => {
    it('shows a new account as it starts: everything on except the starting template', () => {
        const items = list();
        assert.deepEqual(Object.keys(items), ['vendorTasks', 'template', 'reminders', 'emails']);
        assert.deepEqual(
            Object.values(items).map((item) => item.on),
            [true, false, true, true]
        );
        assert.match(items.vendorTasks.detail, /: Deposit, Final payment, Arrival time\.$/);
        assert.match(items.reminders.detail, /^Every morning, 7 days ahead, .*Payments, Tasks, Decisions/);
        assert.match(items.emails.detail, /new inquiries, RSVP answers \(one email each\), answered decisions\.$/);
    });

    it('names only what is on, and is off once nothing is left', () => {
        const some = list({}, { vendorTaskPrefs: { deposit: { on: false } } }).vendorTasks;
        assert.equal(some.on, true);
        assert.doesNotMatch(some.detail, /Deposit/);
        const none = { deposit: { on: false }, finalPayment: { on: false }, confirmArrival: { on: false } };
        assert.equal(list({}, { vendorTaskPrefs: none }).vendorTasks.on, false);

        assert.match(list({}, { defaultTemplateName: 'Classic' }).template.detail, /“Classic”/);
        assert.equal(list({}, { defaultTemplateName: 'Classic' }).template.on, true);

        const weekly = list({ reminderFrequency: 'weekly', reminderDays: 14, reminderKinds: ['tasks'] }).reminders;
        assert.match(weekly.detail, /^Monday mornings, 14 days ahead, .*: Tasks\.$/);
        assert.match(list({ reminderDays: 1 }).reminders.detail, /1 day ahead/);
        assert.equal(list({ reminderEmails: false }).reminders.on, false);

        assert.match(
            list({ notifyKinds: ['rsvps'], rsvpEmailMode: 'daily' }).emails.detail,
            /: RSVP answers \(one summary a day\)\.$/
        );
        assert.equal(list({ notifyKinds: [] }).emails.on, false);
    });

    it('has no link to a Settings card a vendor does not have', () => {
        assert.equal(list().vendorTasks.href, '/settings#card-vendorTasks');
        assert.equal(list({}, { isVendor: true }).vendorTasks.href, null);
    });

    it('is complete in every language, on and off', () => {
        const off = { reminderEmails: false, notifyKinds: [] };
        const prefs = { deposit: { on: false }, finalPayment: { on: false }, confirmArrival: { on: false } };
        for (const lang of ['en', 'es', 'fr', 'pt']) {
            const speak = (key, vars) => translate(lang, key, vars);
            const texts = [
                ...Object.values(list({}, { defaultTemplateName: 'Classic' }, speak)),
                ...Object.values(list({ rsvpEmailMode: 'daily' }, {}, speak)),
                ...Object.values(list(off, { vendorTaskPrefs: prefs }, speak))
            ].flatMap((item) => [item.name, item.detail]);
            for (const text of texts) assert.doesNotMatch(text, /[{}]|automationBuiltin|undefined/, `${lang}: ${text}`);
        }
    });
});
