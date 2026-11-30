import { checkText, collectErrors, isValidDate, readText } from './common.js';

const LIMITS = Object.freeze({ description: 200, fromName: 200 });

/**
 * A gift: what it was, and who it's from (one of the wedding's guests, or a name).
 * @param {object} [body] - req.body
 * @param {string[]} guestIds - Ids of this wedding's guests; any other guest id is refused.
 * @returns {{values: object, data: {description: string, guestId: string|null, fromName: string|null, receivedOn: string|null}, errors: Array}}
 */
const validateGift = (body = {}, guestIds = []) => {
    const values = Object.fromEntries(
        ['description', 'guest_id', 'from_name', 'received_on'].map((field) => [field, readText(body[field])])
    );
    const { errors, fail } = collectErrors();
    checkText(fail, 'description', values.description, { required: true, max: LIMITS.description });
    checkText(fail, 'from_name', values.from_name, { max: LIMITS.fromName });
    if (values.guest_id !== '' && !guestIds.includes(values.guest_id)) fail('guest_id', 'validation.choice');
    else if (values.guest_id === '' && values.from_name === '') fail('from_name', 'gifts.needGiver');
    if (values.received_on !== '' && !isValidDate(values.received_on)) fail('received_on', 'validation.date');
    return {
        values,
        data: {
            description: values.description,
            guestId: values.guest_id || null,
            // A gift from a guest is named by the guest; a typed name only counts without one.
            fromName: values.guest_id ? null : values.from_name || null,
            receivedOn: values.received_on || null
        },
        errors
    };
};

export { validateGift };
