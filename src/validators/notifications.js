import { NOTIFY_KINDS, RSVP_EMAIL_MODES } from '../constants.js';

/** Kinds only a planner is offered; anyone else keeps whatever they had. */
const PLANNER_ONLY_KINDS = Object.freeze(['inquiries']);

/**
 * The event email form: one box per kind (`notify_<kind>`), and how RSVP emails come
 * (`rsvp_mode`: one per answer or a daily summary, CLD-050). Nothing can be wrong in it: an
 * unticked box turns that email off, and a missing or unknown RSVP choice keeps the current one.
 * A kind the form does not show this person is kept as it was.
 * @param {object} [body] - req.body
 * @param {{current: string[], currentRsvpMode?: string, isPlanner: boolean}} person
 * @returns {{values: {kinds: string[], rsvpMode: string}, data: {kinds: string[], rsvpMode: string}, errors: Array}}
 */
const validateNotifyKinds = (body = {}, { current, currentRsvpMode = RSVP_EMAIL_MODES[0], isPlanner }) => {
    const shown = (kind) => isPlanner || !PLANNER_ONLY_KINDS.includes(kind);
    const kinds = NOTIFY_KINDS.filter((kind) =>
        shown(kind) ? body[`notify_${kind}`] === 'on' : current.includes(kind)
    );
    const rsvpMode = RSVP_EMAIL_MODES.includes(body.rsvp_mode) ? body.rsvp_mode : currentRsvpMode;
    return { values: { kinds, rsvpMode }, data: { kinds, rsvpMode }, errors: [] };
};

/**
 * The kinds the form shows a person.
 * @param {boolean} isPlanner
 * @returns {string[]}
 */
const notifyKindsFor = (isPlanner) => NOTIFY_KINDS.filter((kind) => isPlanner || !PLANNER_ONLY_KINDS.includes(kind));

export { validateNotifyKinds, notifyKindsFor };
