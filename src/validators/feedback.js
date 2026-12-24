import { FEEDBACK_MESSAGE_MAX } from '../constants.js';
import { checkText, collectErrors, readText } from './common.js';

/**
 * A founding planner's feedback (CLD-105): one message, required.
 * @param {object} [body] - req.body
 * @returns {{values: {message: string}, data: {message: string}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateFeedback = (body = {}) => {
    const { errors, fail } = collectErrors();
    const message = readText(body.message);
    checkText(fail, 'message', message, { required: true, max: FEEDBACK_MESSAGE_MAX });
    return { values: { message }, data: { message }, errors };
};

export { validateFeedback };
