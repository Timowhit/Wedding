import {
    createHotelBlock,
    deleteHotelBlock,
    findGuestsWithoutHotel,
    findHotelBlock,
    findHotelBlocks,
    removeGuestFromHotel,
    setGuestHotel,
    updateHotelBlock
} from '../models/hotels.js';
import { setFlash } from '../utils/flash.js';
import { weddingToday } from '../utils/today.js';
import { isUuid, readText } from '../validators/common.js';
import { validateHotelBlock } from '../validators/hotels.js';

const EMPTY_BLOCK = { name: '', address: '', rooms: '', booking_code: '', booking_url: '', book_by: '', notes: '' };

const renderHotels = async (req, res, { status = 200, form } = {}) => {
    const [blocks, unplaced] = await Promise.all([
        findHotelBlocks(req.wedding.id),
        findGuestsWithoutHotel(req.wedding.id)
    ]);
    res.status(status).render('hotels', {
        title: req.t('hotels.title'),
        blocks,
        unplaced,
        today: weddingToday(req.wedding),
        form: form ?? { values: EMPTY_BLOCK, errors: [] }
    });
};

/** GET /hotels (member) */
const showHotels = (req, res) => renderHotels(req, res);

/** POST /hotels (editor): a new room block. */
const processNewHotel = async (req, res) => {
    const { values, data, errors } = validateHotelBlock(req.body);
    if (errors.length > 0) return renderHotels(req, res, { status: 400, form: { values, errors } });
    const block = await createHotelBlock(req.wedding.id, data);
    setFlash(req, 'success', 'hotels.added', { name: block.name });
    res.redirect('/hotels');
};

/** A block's details as form values (nulls become empty strings). */
const toFormValues = (block) =>
    Object.fromEntries(
        Object.keys(EMPTY_BLOCK).map((field) => [field, block[field] === null ? '' : String(block[field])])
    );

const renderEdit = (req, res, { status = 200, id, values, errors = [] }) =>
    res.status(status).render('edit-hotel', {
        title: req.t('hotels.editTitle'),
        formAction: `/hotels/${id}/edit`,
        values,
        errors
    });

/** GET /hotels/:id/edit (editor) */
const showEditHotel = async (req, res, next) => {
    const block = isUuid(req.params.id) ? await findHotelBlock(req.params.id, req.wedding.id) : null;
    if (!block) return next();
    renderEdit(req, res, { id: block.id, values: toFormValues(block) });
};

/** POST /hotels/:id/edit (editor): new details; the guests stay in the block. */
const processEditHotel = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const { values, data, errors } = validateHotelBlock(req.body);
    if (errors.length > 0) return renderEdit(req, res, { status: 400, id: req.params.id, values, errors });
    const block = await updateHotelBlock(req.params.id, req.wedding.id, data);
    if (!block) return next();
    setFlash(req, 'success', 'hotels.saved', { name: block.name });
    res.redirect('/hotels');
};

/** POST /hotels/:id/delete (editor): its guests stay on the list, with no hotel. */
const processDeleteHotel = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteHotelBlock(req.params.id, req.wedding.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'hotels.removed', { name });
    res.redirect('/hotels');
};

/** POST /hotels/:id/guests (editor): a guest of this wedding stays in this block. */
const processAddGuest = async (req, res, next) => {
    const guestId = readText(req.body?.guest_id);
    if (!isUuid(req.params.id) || !isUuid(guestId)) return next();
    const guest = await setGuestHotel(guestId, req.params.id, req.wedding.id);
    if (!guest) return next();
    setFlash(req, 'success', 'hotels.guestAdded', { name: guest.name });
    res.redirect('/hotels');
};

/** POST /hotels/:id/guests/:guestId/remove (editor) */
const processRemoveGuest = async (req, res, next) => {
    if (!isUuid(req.params.id) || !isUuid(req.params.guestId)) return next();
    const guest = await removeGuestFromHotel(req.params.guestId, req.params.id, req.wedding.id);
    if (!guest) return next();
    setFlash(req, 'success', 'hotels.guestRemoved', { name: guest.name });
    res.redirect('/hotels');
};

export {
    showHotels,
    processNewHotel,
    showEditHotel,
    processEditHotel,
    processDeleteHotel,
    processAddGuest,
    processRemoveGuest
};
