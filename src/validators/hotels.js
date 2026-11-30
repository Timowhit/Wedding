import { checkText, collectErrors, isHttpUrl, isValidDate, readText } from './common.js';

const LIMITS = Object.freeze({ name: 200, address: 300, bookingCode: 100, notes: 2000 });
/** More rooms than any hotel block holds. */
const MAX_ROOMS = 10_000;

/**
 * A hotel room block. The booking link, when given, must be an http(s) link.
 * @param {object} [body] - req.body
 * @returns {{values: object, data: {name: string, address: string|null, rooms: number|null, bookingCode: string|null, bookingUrl: string|null, bookBy: string|null, notes: string|null}, errors: Array}}
 */
const validateHotelBlock = (body = {}) => {
    const values = Object.fromEntries(
        ['name', 'address', 'rooms', 'booking_code', 'booking_url', 'book_by', 'notes'].map((field) => [
            field,
            readText(body[field])
        ])
    );
    const { errors, fail } = collectErrors();
    checkText(fail, 'name', values.name, { required: true, max: LIMITS.name });
    checkText(fail, 'address', values.address, { max: LIMITS.address });
    checkText(fail, 'booking_code', values.booking_code, { max: LIMITS.bookingCode });
    checkText(fail, 'notes', values.notes, { max: LIMITS.notes });
    const rooms = values.rooms === '' ? null : Number(values.rooms);
    if (rooms !== null && !(/^\d+$/.test(values.rooms) && rooms <= MAX_ROOMS))
        fail('rooms', 'hotels.roomsNumber', { max: MAX_ROOMS });
    if (values.booking_url !== '' && !isHttpUrl(values.booking_url)) fail('booking_url', 'validation.url');
    if (values.book_by !== '' && !isValidDate(values.book_by)) fail('book_by', 'validation.date');
    const orNull = (text) => (text === '' ? null : text);
    return {
        values,
        data: {
            name: values.name,
            address: orNull(values.address),
            rooms,
            bookingCode: orNull(values.booking_code),
            bookingUrl: orNull(values.booking_url),
            bookBy: orNull(values.book_by),
            notes: orNull(values.notes)
        },
        errors
    };
};

export { validateHotelBlock };
