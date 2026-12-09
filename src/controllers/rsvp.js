import {
    createMissingRsvpTokens,
    findRsvpGuest,
    replaceRsvpToken,
    saveRsvpAnswer,
    setRsvpClosesOn
} from '../models/rsvp.js';
import { sendInBackground } from '../services/email.js';
import { notifyRsvp } from '../services/notifications.js';
import { setFlash } from '../utils/flash.js';
import { renderGuests } from './guests.js';
import { toIsoDate } from '../utils/format.js';
import { dayIso, weddingTimeZone, weddingToday } from '../utils/today.js';
import { isUuid } from '../validators/common.js';
import { isRsvpToken, validateRsvpAnswer, validateRsvpSettings } from '../validators/rsvp.js';

/**
 * Answers close after the closing day where the wedding is (its own time zone, CLD-082), and for
 * weddings that are archived. The guest row carries the wedding's `time_zone`.
 */
const isClosed = (guest) =>
    Boolean(guest.archived_at) || (guest.rsvp_closes_on !== null && guest.rsvp_closes_on < weddingToday(guest));

/** The guest's saved answer as form values. */
const savedValues = (guest) => ({
    attending: { Confirmed: 'yes', Declined: 'no' }[guest.rsvp] ?? '',
    meal: guest.meal ?? '',
    diet: guest.diet ?? '',
    accessibility: guest.accessibility ?? '',
    plus_one: guest.plus_one ?? ''
});

const renderRsvp = (req, res, guest, { status = 200, values, errors = [] } = {}) => {
    // A private page: never in search results, never cached by a shared proxy.
    res.set({ 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, no-store' });
    // A public page: it must not tell a signed-in visitor's offline copies that the wedding changed.
    res.locals.publicPage = true;
    res.status(status).render('rsvp', {
        title: req.t('rsvpPage.title', { wedding: guest.wedding_name }),
        invitationPreview: true,
        guest,
        token: req.params.token,
        closed: isClosed(guest),
        weddingDate: guest.wedding_date ? toIsoDate(guest.wedding_date) : null,
        answeredOn: guest.rsvp_answered_at ? dayIso(guest.rsvp_answered_at, weddingTimeZone(guest)) : null,
        values: values ?? savedValues(guest),
        errors
    });
};

/** The guest for the link in the URL, or null (malformed tokens are never looked up). */
const routeGuest = (req) => (isRsvpToken(req.params.token) ? findRsvpGuest(req.params.token) : null);

/** GET /rsvp/:token (public): the guest's own invitation and answer form. */
const showRsvp = async (req, res, next) => {
    const guest = await routeGuest(req);
    if (!guest) return next();
    renderRsvp(req, res, guest);
};

/** POST /rsvp/:token (public): saves the guest's answer, unless answers are closed. */
const processRsvp = async (req, res, next) => {
    const guest = await routeGuest(req);
    if (!guest) return next();
    const { values, data, errors } = validateRsvpAnswer(req.body, { plusOneAllowed: guest.plus_one !== null });
    if (isClosed(guest)) errors.unshift({ field: 'attending', key: 'rsvpPage.closedError' });
    if (errors.length > 0) return renderRsvp(req, res, guest, { status: 400, values, errors });
    if (!(await saveRsvpAnswer(req.params.token, guest.wedding_id, weddingToday(guest), data))) {
        // Answers closed (or the wedding was archived) between loading the guest and saving.
        const errors = [{ field: 'attending', key: 'rsvpPage.closedError' }];
        return renderRsvp(
            req,
            res,
            { ...guest, archived_at: guest.archived_at ?? new Date() },
            { status: 400, values, errors }
        );
    }
    // The owners hear about a new or changed answer, not about a guest editing their meal choice.
    if (guest.rsvp !== data.rsvp) sendInBackground(() => notifyRsvp(guest, data));
    setFlash(req, 'success', data.rsvp === 'Confirmed' ? 'rsvpPage.thanksComing' : 'rsvpPage.thanksNotComing');
    res.redirect(`/rsvp/${req.params.token}`);
};

/** POST /guests/rsvp-links (editor): a link for every guest who has none. */
const processRsvpLinks = async (req, res) => {
    const made = await createMissingRsvpTokens(req.wedding.id);
    setFlash(req, 'success', made === 1 ? 'rsvpLinks.madeOne' : 'rsvpLinks.made', { count: made });
    res.redirect('/guests');
};

/** POST /guests/:id/rsvp-link (editor): a new link for one guest; the old one stops working. */
const processReplaceRsvpLink = async (req, res, next) => {
    const guest = isUuid(req.params.id) ? await replaceRsvpToken(req.params.id, req.wedding.id) : null;
    if (!guest) return next();
    setFlash(req, 'success', 'rsvpLinks.replaced', { name: guest.name });
    res.redirect('/guests');
};

/** POST /guests/rsvp-settings (editor): the closing date for answers. */
const processRsvpSettings = async (req, res) => {
    const { values, data, errors } = validateRsvpSettings(req.body);
    if (errors.length > 0) return renderGuests(req, res, { status: 400, rsvpSettingsForm: { values, errors } });
    await setRsvpClosesOn(req.wedding.id, data.closesOn);
    setFlash(req, 'success', data.closesOn ? 'rsvpLinks.closesSaved' : 'rsvpLinks.closesCleared');
    res.redirect('/guests');
};

export { showRsvp, processRsvp, processRsvpLinks, processReplaceRsvpLink, processRsvpSettings };
