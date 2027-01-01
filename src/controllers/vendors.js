import { countProposalsByVendor, findComparableCategories } from '../models/proposals.js';
import { actorOf } from '../utils/actor.js';
import { weddingToday } from '../utils/today.js';
import { COUNTED_STATUS, VENDOR_CATEGORIES, VENDOR_STATUSES, RATING_MAX } from '../constants.js';
import { addTasksIfMissing, renameVendorTasks } from '../models/checklist.js';
import { findVendorMoney } from '../models/payments.js';
import {
    countVendorPayments,
    createVendor,
    deleteVendor,
    findVendor,
    findVendors,
    hasPaidVendorPayment,
    updateVendor,
    updateVendorStatus
} from '../models/vendors.js';
import { findCustomFields, saveCustomValues } from '../models/custom-fields.js';
import { setFlash } from '../utils/flash.js';
import { readCustomForm } from './custom-fields.js';
import { customFormValues } from '../validators/custom-fields.js';
import { backTo } from '../utils/redirect.js';
import { isUuid, readChoice } from '../validators/common.js';
import { validateVendor } from '../validators/planning.js';
import { toIsoDate } from '../utils/format.js';
import { bookedVendorTasks } from '../utils/vendor-tasks.js';
import { withTransaction } from '../models/db.js';
import { runAutomations } from './automations.js';
import { findWeddingVendorTaskPrefs } from '../models/users.js';

/**
 * Adds a vendor's standard checklist tasks (deposit, final payment, arrival time) when this change
 * made it Booked, then runs the planners' "vendor booked" automations. A vendor that already was
 * Booked gets nothing, so saving it again adds nothing, and tasks someone deleted stay deleted
 * until the vendor is booked again (an automation runs once per vendor even then). A vendor
 * already paid gets no deposit task. The tasks follow the wedding owner's own version (Settings,
 * CLD-051): some may be off, reworded or on other days.
 * Runs in the caller's transaction, so the vendor is never left Booked without its tasks; each
 * automation runs in a savepoint, so a failing one is recorded on the Automations page without
 * undoing the change.
 * @param {import('express').Request} req
 * @param {{id: string, name: string, category: string|null, status: string, previous_status?: string|null}} vendor
 * @param {import('pg').PoolClient} client - The transaction that changed the vendor.
 * @returns {Promise<{added: number, automationFailed: boolean}>} How many tasks were added, and
 *   whether one of the current person's automations failed.
 */
const addBookedVendorTasks = async (req, vendor, client) => {
    if (vendor.status !== COUNTED_STATUS || vendor.previous_status === COUNTED_STATUS) {
        return { added: 0, automationFailed: false };
    }
    const tasks = bookedVendorTasks(vendor, {
        weddingIso: toIsoDate(req.wedding.wedding_date) || null,
        today: weddingToday(req.wedding),
        t: req.t,
        depositPaid: await hasPaidVendorPayment(vendor.id, req.wedding.id, client),
        prefs: await findWeddingVendorTaskPrefs(req.wedding.id, req.session.user.id, client)
    });
    const standard = await addTasksIfMissing(req.wedding.id, tasks, client);
    const automations = await runAutomations(req, client, 'vendor_booked', {
        id: vendor.id,
        filterText: vendor.category ?? ''
    });
    return { added: standard + automations.added, automationFailed: automations.failedForMe };
};

/** The success message for a vendor change, mentioning tasks it added to the checklist. */
const bookedFlash = (req, key, name, { added, automationFailed }) => {
    if (automationFailed) return setFlash(req, 'error', 'automations.failedAfterSave', { name });
    if (added === 0) return setFlash(req, 'success', key, { name });
    setFlash(req, 'success', added === 1 ? 'vendors.bookedTaskOne' : 'vendors.bookedTasks', {
        name,
        count: added
    });
};

const EMPTY_VENDOR = {
    name: '',
    category: VENDOR_CATEGORIES[0],
    phone: '',
    email: '',
    website: '',
    status: VENDOR_STATUSES[0],
    notes: ''
};

/** Turns a vendor row into form values (nulls become empty strings). */
const toFormValues = (vendor) =>
    Object.fromEntries(Object.keys(EMPTY_VENDOR).map((field) => [field, vendor[field] ?? '']));

const renderVendors = async (req, res, { status = 200, vendorForm } = {}) => {
    const activeStatus = readChoice(req.query.status, VENDOR_STATUSES);
    const [vendors, money, paymentCounts, customFields, proposalCounts, comparable] = await Promise.all([
        findVendors(req.wedding.id, activeStatus),
        findVendorMoney(req.wedding.id, weddingToday(req.wedding)),
        countVendorPayments(req.wedding.id),
        findCustomFields(req.wedding.id, 'vendor'),
        countProposalsByVendor(req.wedding.id),
        findComparableCategories(req.wedding.id)
    ]);

    res.status(status).render('vendors', {
        title: req.t('vendors.title'),
        vendors,
        money,
        paymentCounts,
        proposalCounts,
        comparable,
        today: weddingToday(req.wedding),
        categories: VENDOR_CATEGORIES,
        statuses: VENDOR_STATUSES,
        ratingMax: RATING_MAX,
        activeStatus,
        customFields,
        vendorForm: vendorForm ?? { values: EMPTY_VENDOR, errors: [] }
    });
};

const renderEditVendor = async (req, res, { status = 200, id, values, errors = [] }) =>
    res.status(status).render('edit-vendor', {
        title: req.t('vendors.editTitle'),
        formAction: `/vendors/${id}/edit`,
        categories: VENDOR_CATEGORIES,
        statuses: VENDOR_STATUSES,
        customFields: await findCustomFields(req.wedding.id, 'vendor'),
        values,
        errors
    });

const showVendors = (req, res) => renderVendors(req, res);

const processNewVendor = async (req, res) => {
    const { values, data, errors } = validateVendor(req.body);
    const custom = await readCustomForm(req, 'vendor');
    errors.push(...custom.errors);
    if (errors.length > 0)
        return renderVendors(req, res, {
            status: 400,
            vendorForm: { values: { ...values, custom: custom.values }, errors }
        });

    const { vendor, booked } = await withTransaction(async (client) => {
        const created = await createVendor(req.wedding.id, data, client);
        return { vendor: created, booked: await addBookedVendorTasks(req, created, client) };
    });
    await saveCustomValues('vendor', vendor.id, req.wedding.id, custom.data);
    bookedFlash(req, 'vendors.added', vendor.name, booked);
    res.redirect(backTo(req, '/vendors'));
};

const showEditVendor = async (req, res, next) => {
    const vendor = isUuid(req.params.id) ? await findVendor(req.params.id, req.wedding.id) : null;
    if (!vendor) return next();
    renderEditVendor(req, res, {
        id: vendor.id,
        values: { ...toFormValues(vendor), custom: customFormValues(vendor.custom) }
    });
};

const processEditVendor = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const { values, data, errors } = validateVendor(req.body);
    const custom = await readCustomForm(req, 'vendor');
    errors.push(...custom.errors);
    if (errors.length > 0)
        return renderEditVendor(req, res, {
            status: 400,
            id: req.params.id,
            values: { ...values, custom: custom.values },
            errors
        });

    const result = await withTransaction(async (client) => {
        const vendor = await updateVendor(req.params.id, req.wedding.id, data, client);
        if (!vendor) return null;
        await renameVendorTasks(req.wedding.id, vendor.id, vendor.previous_name, vendor.name, client);
        return { updated: vendor, booked: await addBookedVendorTasks(req, vendor, client) };
    });
    if (!result) return next();
    const { updated, booked } = result;
    await saveCustomValues('vendor', updated.id, req.wedding.id, custom.data);
    bookedFlash(req, 'vendors.saved', updated.name, booked);
    res.redirect(backTo(req, '/vendors'));
};

/** The status picker on each row: sets the chosen booking status. */
const processSetStatus = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const status = readChoice(req.body?.status, VENDOR_STATUSES);
    if (!status) {
        setFlash(req, 'error', 'validation.choice');
        return res.redirect(backTo(req, '/vendors'));
    }
    const result = await withTransaction(async (client) => {
        const vendor = await updateVendorStatus(req.params.id, req.wedding.id, status, client);
        return vendor && { vendor, booked: await addBookedVendorTasks(req, vendor, client) };
    });
    if (!result) return next();
    bookedFlash(req, 'vendors.statusSaved', result.vendor.name, result.booked);
    res.redirect(backTo(req, '/vendors'));
};

const processDeleteVendor = async (req, res, next) => {
    const name = isUuid(req.params.id) ? await deleteVendor(req.params.id, req.wedding.id, actorOf(req)) : null;
    if (name === null) return next();
    setFlash(req, 'success', 'vendors.removed', { name });
    res.redirect(backTo(req, '/vendors'));
};

export {
    addBookedVendorTasks,
    showVendors,
    processNewVendor,
    showEditVendor,
    processEditVendor,
    processSetStatus,
    processDeleteVendor
};
