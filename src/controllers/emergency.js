import { EMERGENCY_FIELDS, findEmergencyInfo, saveEmergencyInfo } from '../models/emergency.js';
import { findVendors } from '../models/vendors.js';
import { setFlash } from '../utils/flash.js';
import { validateEmergencyInfo } from '../validators/emergency.js';

/**
 * What the emergency card shows: the saved information and booked vendors with a phone number.
 * A vendor member sees the venue and hospital but not the other vendors' numbers, as on the
 * rest of the schedule.
 * @param {import('express').Request} req - With req.wedding loaded.
 * @returns {Promise<{emergency: Object|null, emergencyVendors: Array<{id: string, name: string, category: string, phone: string}>}>}
 */
const loadEmergencyCard = async (req) => {
    const isVendor = req.wedding.role === 'vendor';
    const [emergency, booked] = await Promise.all([
        findEmergencyInfo(req.wedding.id),
        isVendor ? [] : findVendors(req.wedding.id, 'Booked')
    ]);
    const emergencyVendors = booked
        .filter((vendor) => vendor.phone && vendor.phone.trim() !== '')
        .map(({ id, name, category, phone }) => ({ id, name, category, phone }));
    return { emergency, emergencyVendors };
};

/** Turns the saved row into form values (nulls become empty strings). */
const toFormValues = (info) => Object.fromEntries(EMERGENCY_FIELDS.map((field) => [field, info?.[field] ?? '']));

const renderEmergency = (req, res, { status = 200, values, errors = [] }) =>
    res.status(status).render('edit-emergency', { title: req.t('emergency.editTitle'), values, errors });

/** GET /schedule/emergency: the form for the venue contact, nearest hospital and notes. */
const showEmergency = async (req, res) =>
    renderEmergency(req, res, { values: toFormValues(await findEmergencyInfo(req.wedding.id)) });

/** POST /schedule/emergency */
const processEmergency = async (req, res) => {
    const { values, data, errors } = validateEmergencyInfo(req.body);
    if (errors.length > 0) return renderEmergency(req, res, { status: 400, values, errors });
    await saveEmergencyInfo(req.wedding.id, data);
    setFlash(req, 'success', 'emergency.saved');
    res.redirect('/schedule/day');
};

export { loadEmergencyCard, showEmergency, processEmergency };
