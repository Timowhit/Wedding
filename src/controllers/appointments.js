import {
    createAppointment,
    deleteAppointment,
    findAppointment,
    findAppointments,
    updateAppointment
} from '../models/appointments.js';
import { findVendors } from '../models/vendors.js';
import { cleanFileName, contentDisposition } from '../utils/file-types.js';
import { buildIcs } from '../utils/ics.js';
import { setFlash } from '../utils/flash.js';
import { weddingNow, weddingTimeZone } from '../utils/today.js';
import { validateAppointment } from '../validators/appointments.js';
import { isUuid } from '../validators/common.js';

const EMPTY_APPOINTMENT = {
    title: '',
    starts_on: '',
    starts_at: '',
    ends_at: '',
    location: '',
    attendees: '',
    notes: '',
    vendor_id: ''
};

/** Turns an appointment row into form values (nulls become empty strings). */
const toFormValues = (row) =>
    Object.fromEntries(Object.keys(EMPTY_APPOINTMENT).map((field) => [field, row[field] ?? '']));

/** A vendor member sees only the appointments linked to their vendor. */
const ownVendor = (req) => (req.wedding.role === 'vendor' ? req.wedding.vendor_id : null);

/** Validates against this wedding's own vendors, so a forged vendor id is refused. */
const validateForWedding = async (req) =>
    validateAppointment(
        req.body,
        (await findVendors(req.wedding.id)).map((vendor) => vendor.id)
    );

const renderAppointments = async (req, res, { status = 200, form } = {}) => {
    const vendorId = ownVendor(req);
    const [{ upcoming, past }, vendors] = await Promise.all([
        findAppointments(req.wedding.id, weddingNow(req.wedding), vendorId),
        vendorId ? [] : findVendors(req.wedding.id)
    ]);
    res.status(status).render('appointments', {
        title: req.t('appointments.title'),
        upcoming,
        past,
        vendors,
        form: form ?? { values: EMPTY_APPOINTMENT, errors: [] }
    });
};

const renderEdit = async (req, res, { status = 200, id, values, errors = [] }) =>
    res.status(status).render('edit-appointment', {
        title: req.t('appointments.editTitle'),
        formAction: `/appointments/${id}/edit`,
        vendors: await findVendors(req.wedding.id),
        values,
        errors
    });

const showAppointments = (req, res) => renderAppointments(req, res);

const processNewAppointment = async (req, res) => {
    const { values, data, errors } = await validateForWedding(req);
    if (errors.length > 0) return renderAppointments(req, res, { status: 400, form: { values, errors } });
    const appointment = await createAppointment(req.wedding.id, data);
    setFlash(req, 'success', 'appointments.added', { title: appointment.title });
    res.redirect('/appointments');
};

const showEditAppointment = async (req, res, next) => {
    const appointment = isUuid(req.params.id) ? await findAppointment(req.params.id, req.wedding.id) : null;
    if (!appointment) return next();
    renderEdit(req, res, { id: appointment.id, values: toFormValues(appointment) });
};

const processEditAppointment = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const { values, data, errors } = await validateForWedding(req);
    if (errors.length > 0) return renderEdit(req, res, { status: 400, id: req.params.id, values, errors });
    const updated = await updateAppointment(req.params.id, req.wedding.id, data);
    if (!updated) return next();
    setFlash(req, 'success', 'appointments.saved', { title: updated.title });
    res.redirect('/appointments');
};

const processDeleteAppointment = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteAppointment(req.params.id, req.wedding.id) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'appointments.removed', { name });
    res.redirect('/appointments');
};

/** GET /appointments/:id/calendar.ics: the appointment as a file for a phone or desktop calendar. */
const downloadAppointmentIcs = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const appointment = await findAppointment(req.params.id, req.wedding.id);
    const vendorId = ownVendor(req);
    if (!appointment || (vendorId && appointment.vendor_id !== vendorId)) return next();
    const description = [
        appointment.attendees ? req.t('appointments.with', { names: appointment.attendees }) : null,
        appointment.notes
    ]
        .filter(Boolean)
        .join('\n\n');
    res.set({
        'Content-Type': 'text/calendar; charset=utf-8',
        // Inline, so a phone hands it straight to its calendar instead of saving a file.
        'Content-Disposition': contentDisposition(
            `${cleanFileName(appointment.title.replace(/[\\/]/g, '-'))}.ics`,
            true
        ),
        // Notes and attendees: not to be kept by shared caches, or after someone leaves the wedding.
        'Cache-Control': 'private, no-store'
    });
    res.send(
        buildIcs(appointment, {
            description: description || null,
            // The wedding's own zone (CLD-082): a destination wedding's 3 PM is 3 PM where it happens.
            timeZone: weddingTimeZone(req.wedding)
        })
    );
};

export {
    showAppointments,
    downloadAppointmentIcs,
    processNewAppointment,
    showEditAppointment,
    processEditAppointment,
    processDeleteAppointment
};
