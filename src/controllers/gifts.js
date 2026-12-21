import { countThanksToSend, createGift, deleteGift, findGifts, setGiftThanked } from '../models/gifts.js';
import { findGuests } from '../models/guests.js';
import { setFlash } from '../utils/flash.js';
import { weddingToday } from '../utils/today.js';
import { isUuid } from '../validators/common.js';
import { validateGift } from '../validators/gifts.js';

const EMPTY_GIFT = { description: '', guest_id: '', from_name: '', received_on: '' };

const renderGifts = async (req, res, { status = 200, form } = {}) => {
    const [gifts, guests, toThank] = await Promise.all([
        findGifts(req.wedding.id),
        findGuests(req.wedding.id),
        countThanksToSend(req.wedding.id)
    ]);
    res.status(status).render('gifts', {
        title: req.t('gifts.title'),
        gifts,
        guests,
        toThank,
        form: form ?? { values: EMPTY_GIFT, errors: [] }
    });
};

/** GET /gifts (member) */
const showGifts = (req, res) => renderGifts(req, res);

/** POST /gifts (editor): a gift from one of this wedding's guests, or from a name. */
const processNewGift = async (req, res) => {
    const guests = await findGuests(req.wedding.id);
    const { values, data, errors } = validateGift(req.body, guests);
    if (errors.length > 0) return renderGifts(req, res, { status: 400, form: { values, errors } });
    const gift = await createGift(req.wedding.id, data);
    setFlash(req, 'success', 'gifts.added', { name: gift.description });
    res.redirect('/gifts');
};

/** POST /gifts/:id/thanked (editor): thanked=1 marks the note sent today, thanked=0 not sent. */
const processThanked = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const thanked = req.body?.thanked === '1';
    const gift = await setGiftThanked(req.params.id, req.wedding.id, thanked ? weddingToday(req.wedding) : null);
    if (!gift) return next();
    setFlash(req, 'success', thanked ? 'gifts.thanked' : 'gifts.notThanked', { name: gift.description });
    res.redirect('/gifts');
};

/** POST /gifts/:id/delete (editor) */
const processDeleteGift = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteGift(req.params.id, req.wedding.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'gifts.removed', { name });
    res.redirect('/gifts');
};

export { showGifts, processNewGift, processThanked, processDeleteGift };
