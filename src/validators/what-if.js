import { collectErrors, parseMoney, readText } from './common.js';

/** More guests than any wedding plans for. */
const MAX_WHAT_IF_GUESTS = 10_000;
/**
 * The most a cost per guest can be. With MAX_WHAT_IF_GUESTS it keeps guests × cost (worked out in
 * cents) far inside the numbers JavaScript adds exactly, and the result fits a saved plan.
 */
const MAX_WHAT_IF_PER_GUEST = 100_000;
const WHOLE_NUMBER = /^\d+$/;

/** The form field holding a category's tried plan. */
const planField = (id) => `plan_${id}`;

/**
 * Reads the "what if" numbers: a plan per category (blank = none), and optionally a guest count
 * and a cost per guest, either on top of the plans or standing in for one category's plan. Only the wedding's own category ids are read, so a forged field is ignored.
 * @param {object} [input] - req.query or req.body
 * @param {string[]} categoryIds - The wedding's budget category ids.
 * @param {{defaults?: {plans?: Object<string, string>, guests?: string}}} [options] - Values shown when a field is absent.
 * @returns {{values: {guests: string, per_guest: string, per_guest_for: string, plans: Object<string, string>}, data: {guests: number|null, perGuest: number|null, perGuestFor: string|null, plans: Array<{id: string, planned: number|null}>}, errors: Array}}
 */
const validateWhatIf = (input = {}, categoryIds = [], { defaults = {} } = {}) => {
    const { errors, fail } = collectErrors();
    const read = (name, fallback = '') => (input[name] === undefined ? fallback : readText(input[name]));
    const values = {
        guests: read('guests', defaults.guests ?? ''),
        per_guest: read('per_guest'),
        per_guest_for: read('per_guest_for'),
        plans: Object.fromEntries(categoryIds.map((id) => [id, read(planField(id), defaults.plans?.[id] ?? '')]))
    };
    const plans = categoryIds.map((id) => {
        const text = values.plans[id];
        if (text === '') return { id, planned: null };
        const planned = parseMoney(text);
        if (planned === null) fail(planField(id), 'validation.amount');
        return { id, planned };
    });
    let guests = null;
    if (values.guests !== '') {
        guests = Number(values.guests);
        if (!WHOLE_NUMBER.test(values.guests) || guests > MAX_WHAT_IF_GUESTS)
            fail('guests', 'whatIf.guestsNumber', { max: MAX_WHAT_IF_GUESTS });
    }
    let perGuest = null;
    if (values.per_guest !== '') {
        perGuest = parseMoney(values.per_guest);
        if (perGuest === null) fail('per_guest', 'validation.amount');
        else if (perGuest > MAX_WHAT_IF_PER_GUEST)
            fail('per_guest', 'whatIf.perGuestMax', { max: MAX_WHAT_IF_PER_GUEST });
        // A cost per guest needs a number of guests to multiply; without one it would be ignored.
        if (values.guests === '') fail('guests', 'whatIf.guestsNeeded');
    }
    // Which category's plan the guest cost stands in for; anything but one of the wedding's own is "on top".
    const perGuestFor = categoryIds.includes(values.per_guest_for) ? values.per_guest_for : null;
    return { values, data: { guests, perGuest, perGuestFor, plans }, errors };
};

export { validateWhatIf, planField, MAX_WHAT_IF_GUESTS, MAX_WHAT_IF_PER_GUEST };
