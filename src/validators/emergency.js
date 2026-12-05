import { checkText, collectErrors, readText } from './common.js';

const LIMITS = Object.freeze({ name: 200, phone: 50, address: 300, notes: 2000 });
const FIELD_LIMITS = Object.freeze({
    venue_contact: LIMITS.name,
    venue_phone: LIMITS.phone,
    venue_address: LIMITS.address,
    hospital_name: LIMITS.name,
    hospital_phone: LIMITS.phone,
    hospital_address: LIMITS.address,
    notes: LIMITS.notes
});
// Digits, spaces and the usual separators; at least one digit so a tel: link dials something.
const PHONE_PATTERN = /^(?=.*\d)[\d\s+().\-/]+$/;

/**
 * The wedding's emergency information. Every field is optional; phone numbers must look like one,
 * because the day-of page turns them into tap-to-call links.
 * @param {object} [body] - req.body
 * @returns {{values: object, data: {venueContact: string|null, venuePhone: string|null, venueAddress: string|null, hospitalName: string|null, hospitalPhone: string|null, hospitalAddress: string|null, notes: string|null}, errors: Array}}
 */
const validateEmergencyInfo = (body = {}) => {
    const values = Object.fromEntries(Object.keys(FIELD_LIMITS).map((field) => [field, readText(body[field])]));
    const { errors, fail } = collectErrors();
    for (const [field, max] of Object.entries(FIELD_LIMITS)) checkText(fail, field, values[field], { max });
    for (const field of ['venue_phone', 'hospital_phone'])
        if (values[field] !== '' && values[field].length <= LIMITS.phone && !PHONE_PATTERN.test(values[field]))
            fail(field, 'validation.phone');
    const orNull = (text) => (text === '' ? null : text);
    return {
        values,
        data: {
            venueContact: orNull(values.venue_contact),
            venuePhone: orNull(values.venue_phone),
            venueAddress: orNull(values.venue_address),
            hospitalName: orNull(values.hospital_name),
            hospitalPhone: orNull(values.hospital_phone),
            hospitalAddress: orNull(values.hospital_address),
            notes: orNull(values.notes)
        },
        errors
    };
};

export { validateEmergencyInfo };
