import { GUEST_IMPORT_TEXT_MAX, validateGuestImport } from '../validators/guest-import.js';
import { appUrl } from '../utils/app-url.js';
import { dayIso } from '../utils/today.js';
import { RSVP_STATUSES } from '../constants.js';
import {
    createGuest,
    addGuestsIfMissing,
    deleteGuest,
    findGuest,
    findGuestNames,
    findGuestStats,
    findGuests,
    findMealOptions,
    findMealSummary,
    updateGuest,
    updateGuestRsvp
} from '../models/guests.js';
import { findCustomFields, saveCustomValues } from '../models/custom-fields.js';
import { setFlash } from '../utils/flash.js';
import { readCustomForm } from './custom-fields.js';
import { customFormValues } from '../validators/custom-fields.js';
import { backTo } from '../utils/redirect.js';
import { isUuid, readChoice } from '../validators/common.js';
import { validateGuest } from '../validators/planning.js';

const EMPTY_GUEST = {
    name: '',
    rsvp: 'Pending',
    diet: '',
    plus_one: '',
    group_name: '',
    meal: '',
    accessibility: ''
};

const renderGuests = async (req, res, { status = 200, guestForm, importForm } = {}) => {
const renderGuests = async (req, res, { status = 200, guestForm, rsvpSettingsForm } = {}) => {
    const rsvp = readChoice(req.query.rsvp, RSVP_STATUSES);
    const [guests, stats, mealSummary, mealOptions, customFields] = await Promise.all([
        findGuests(req.wedding.id, rsvp),
        findGuestStats(req.wedding.id),
        findMealSummary(req.wedding.id),
        findMealOptions(req.wedding.id),
        findCustomFields(req.wedding.id, 'guest')
    ]);

    res.status(status).render('guests', {
        title: req.t('guests.title'),
        // The day each guest answered online, in the wedding's time zone.
        guests: guests.map((guest) => ({
            ...guest,
            rsvp_answered_on: guest.rsvp_answered_at ? dayIso(guest.rsvp_answered_at) : null
        })),
        stats,
        statuses: RSVP_STATUSES,
        activeRsvp: rsvp,
        mealSummary,
        mealOptions,
        customFields,
        guestForm: guestForm ?? { values: EMPTY_GUEST, errors: [] },
        importForm: importForm ?? { values: { text: '' }, errors: [] },
        importTextMax: GUEST_IMPORT_TEXT_MAX
        rsvpBase: appUrl(req),
        rsvpSettingsForm: rsvpSettingsForm ?? {
            values: { rsvp_closes_on: req.wedding.rsvp_closes_on ?? '' },
            errors: []
        },
        guestForm: guestForm ?? { values: EMPTY_GUEST, errors: [] }
    });
};

/** POST /guests/import: a preview of what a pasted list would add; nothing is saved yet. */
const processImportPreview = async (req, res) => {
    const { values, rows, errors } = validateGuestImport(req.body?.text, await findGuestNames(req.wedding.id));
    if (errors.length > 0) return renderGuests(req, res, { status: 400, importForm: { values, errors } });
    res.render('guest-import', {
        title: req.t('guestImport.title'),
        text: values.text,
        textMax: GUEST_IMPORT_TEXT_MAX,
        returnTo: backTo(req, '/guests'),
        rows,
        newCount: rows.filter((row) => row.status === 'new').length
    });
};

/** POST /guests/import/confirm: checks the same text again on the server and adds the new guests. */
const processImportConfirm = async (req, res) => {
    const { values, rows, errors } = validateGuestImport(req.body?.text, await findGuestNames(req.wedding.id));
    if (errors.length > 0) return renderGuests(req, res, { status: 400, importForm: { values, errors } });
    const added = await addGuestsIfMissing(
        req.wedding.id,
        rows.filter((row) => row.status === 'new').map((row) => row.data)
    );
    setFlash(req, 'success', added === 1 ? 'guestImport.addedOne' : 'guestImport.added', { count: added });
    res.redirect(backTo(req, '/guests'));
};

const renderEditGuest = async (req, res, { status = 200, id, values, errors = [] }) =>
    res.status(status).render('edit-guest', {
        title: req.t('guests.editTitle'),
        formAction: `/guests/${id}/edit`,
        statuses: RSVP_STATUSES,
        mealOptions: await findMealOptions(req.wedding.id),
        customFields: await findCustomFields(req.wedding.id, 'guest'),
        values,
        errors
    });

const showGuests = (req, res) => renderGuests(req, res);

const processNewGuest = async (req, res) => {
    const { values, data, errors } = validateGuest(req.body);
    const custom = await readCustomForm(req, 'guest');
    errors.push(...custom.errors);
    if (errors.length > 0)
        return renderGuests(req, res, {
            status: 400,
            guestForm: { values: { ...values, custom: custom.values }, errors }
        });

    const guest = await createGuest(req.wedding.id, data);
    await saveCustomValues('guest', guest.id, req.wedding.id, custom.data);
    setFlash(req, 'success', 'guests.added', { name: guest.name });
    res.redirect(backTo(req, '/guests'));
};

const showEditGuest = async (req, res, next) => {
    const guest = isUuid(req.params.id) ? await findGuest(req.params.id, req.wedding.id) : null;
    if (!guest) return next();
    renderEditGuest(req, res, {
        id: guest.id,
        values: {
            name: guest.name,
            rsvp: guest.rsvp,
            diet: guest.diet ?? '',
            plus_one: guest.plus_one ?? '',
            meal: guest.meal ?? '',
            accessibility: guest.accessibility ?? '',
            group_name: guest.group_name ?? '',
            custom: customFormValues(guest.custom)
        }
    });
};

const processEditGuest = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const { values, data, errors } = validateGuest(req.body);
    const custom = await readCustomForm(req, 'guest');
    errors.push(...custom.errors);
    if (errors.length > 0)
        return renderEditGuest(req, res, {
            status: 400,
            id: req.params.id,
            values: { ...values, custom: custom.values },
            errors
        });

    const updated = await updateGuest(req.params.id, req.wedding.id, data);
    if (!updated) return next();
    await saveCustomValues('guest', updated.id, req.wedding.id, custom.data);
    setFlash(req, 'success', 'guests.saved', { name: updated.name });
    res.redirect(backTo(req, '/guests'));
};

/** The RSVP picker on each row: sets the chosen status. */
const processSetRsvp = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const rsvp = readChoice(req.body?.rsvp, RSVP_STATUSES);
    if (!rsvp) {
        setFlash(req, 'error', 'validation.choice');
        return res.redirect(backTo(req, '/guests'));
    }
    const guest = await updateGuestRsvp(req.params.id, req.wedding.id, rsvp);
    if (!guest) return next();
    setFlash(req, 'success', 'guests.rsvpSaved', { name: guest.name });
    res.redirect(backTo(req, '/guests'));
};

const processDeleteGuest = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteGuest(req.params.id, req.wedding.id))) return next();
    setFlash(req, 'success', 'guests.removed');
    res.redirect(backTo(req, '/guests'));
};

export {
    renderGuests,
    showGuests,
    processNewGuest,
    showEditGuest,
    processEditGuest,
    processSetRsvp,
    processDeleteGuest,
    processImportPreview,
    processImportConfirm
    processDeleteGuest
};
