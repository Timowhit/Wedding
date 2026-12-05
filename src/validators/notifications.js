import { NOTIFY_KINDS } from '../constants.js';

/** Kinds only a planner is offered; anyone else keeps whatever they had. */
const PLANNER_ONLY_KINDS = Object.freeze(['inquiries']);

/**
 * The event email form: one box per kind (`notify_<kind>`). Nothing can be wrong in it: an
 * unticked box turns that email off. A kind the form does not show this person is kept as it was.
 * @param {object} [body] - req.body
 * @param {{current: string[], isPlanner: boolean}} person
 * @returns {{values: {kinds: string[]}, data: {kinds: string[]}, errors: Array}}
 */
const validateNotifyKinds = (body = {}, { current, isPlanner }) => {
    const shown = (kind) => isPlanner || !PLANNER_ONLY_KINDS.includes(kind);
    const kinds = NOTIFY_KINDS.filter((kind) =>
        shown(kind) ? body[`notify_${kind}`] === 'on' : current.includes(kind)
    );
    return { values: { kinds }, data: { kinds }, errors: [] };
};

/**
 * The kinds the form shows a person.
 * @param {boolean} isPlanner
 * @returns {string[]}
 */
const notifyKindsFor = (isPlanner) => NOTIFY_KINDS.filter((kind) => isPlanner || !PLANNER_ONLY_KINDS.includes(kind));

export { validateNotifyKinds, notifyKindsFor };
