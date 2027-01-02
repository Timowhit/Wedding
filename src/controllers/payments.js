import {
    DEPOSIT_KINDS,
    FILE_KINDS,
    FILE_NOTE_MAX,
    FINAL_PAYMENT_DAYS,
    MAX_FILE_MB,
    PROPOSAL_STATUSES,
    RATING_MAX,
    VENDOR_AVAILABILITY,
    VENDOR_MONEY_CHANGES_SHOWN,
    VENDOR_STATUSES,
    VENDOR_TASK_DAYS_MAX
} from '../constants.js';
import { findFiles } from '../models/files.js';
import { findMoneyChanges } from '../models/money-changes.js';
import { findProposals } from '../models/proposals.js';
import {
    createPayment,
    createPaymentPlan,
    deletePayment,
    findPayment,
    findPayments,
    findVendorMoney,
    setPaymentPaid,
    updatePayment
} from '../models/payments.js';
import { findVendor, rateVendor, updateContract } from '../models/vendors.js';
import { actorOf } from '../utils/actor.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { describeMoneyChange } from '../utils/money-changes.js';
import { weddingTimeZone, weddingToday } from '../utils/today.js';
import { isUuid } from '../validators/common.js';
import { validateContract, validatePayment, validatePaymentPlan } from '../validators/payments.js';
import { dueDateFrom } from '../validators/templates.js';
import { validateRating } from '../validators/wrapup.js';

const EMPTY_PAYMENT = { label: '', amount: '', due_date: '', paid_on: '', note: '', file_id: '' };
const EMPTY_PLAN = {
    deposit: '',
    deposit_kind: DEPOSIT_KINDS[0],
    deposit_due: '',
    final_days: String(FINAL_PAYMENT_DAYS)
};
const EMPTY_PROPOSAL = { title: '', amount: '', valid_until: '', file_id: '', notes: '' };

/** The vendor named in the route, if it belongs to the active wedding. */
const routeVendor = (req) => (isUuid(req.params.id) ? findVendor(req.params.id, req.wedding.id) : null);

/** The payment named in the route, if it belongs to the active wedding. */
const routePayment = (req) => (isUuid(req.params.id) ? findPayment(req.params.id, req.wedding.id) : null);

const contractValues = (vendor) => ({
    contract_total: vendor.contract_total === null ? '' : String(vendor.contract_total),
    contract_signed_on: toIsoDate(vendor.contract_signed_on),
    contract_url: vendor.contract_url ?? '',
    contract_includes: vendor.contract_includes ?? '',
    contract_cancellation: vendor.contract_cancellation ?? ''
});

const paymentValues = (payment) => ({
    label: payment.label ?? '',
    amount: String(payment.amount),
    due_date: toIsoDate(payment.due_date),
    paid_on: toIsoDate(payment.paid_on),
    note: payment.note ?? '',
    file_id: payment.file_id ?? ''
});

/** Ids of a vendor's files, which a payment may point at. */
const vendorFileIds = async (vendorId, weddingId) => (await findFiles(weddingId, { vendorId })).map((file) => file.id);

/**
 * The vendor page. The upload form comes back with its errors when an upload from here failed.
 */
const renderVendorPage = async (
    req,
    res,
    vendor,
    { status = 200, paymentForm, planForm, ratingForm, uploadForm, availabilityForm, proposalForm, inviteForm } = {}
) => {
    const today = weddingToday(req.wedding);
    const [payments, money, vendorFiles, proposals, history] = await Promise.all([
        findPayments(vendor.id, req.wedding.id),
        findVendorMoney(req.wedding.id, today),
        findFiles(req.wedding.id, { vendorId: vendor.id }),
        findProposals(vendor.id, req.wedding.id),
        // The couple's side only: a vendor sees the figures as they are, not how they got there.
        res.locals.isVendor
            ? { changes: [] }
            : findMoneyChanges(req.wedding.id, {
                  vendorId: vendor.id,
                  limit: VENDOR_MONEY_CHANGES_SHOWN,
                  timeZone: weddingTimeZone(req.wedding)
              })
    ]);
    res.status(status).render('vendor', {
        title: vendor.name,
        vendor,
        statuses: VENDOR_STATUSES,
        payments,
        money: money.get(vendor.id),
        moneyChanges: history.changes.map((change) => ({
            ...change,
            ...describeMoneyChange(req.t, res.locals, change)
        })),
        today,
        paymentForm: paymentForm ?? { values: EMPTY_PAYMENT, errors: [] },
        planForm: planForm ?? { values: EMPTY_PLAN, errors: [] },
        depositKinds: DEPOSIT_KINDS,
        finalDaysMax: VENDOR_TASK_DAYS_MAX,
        hasWeddingDate: Boolean(req.wedding.wedding_date),
        ratingForm: ratingForm ?? {
            values: { rating: vendor.rating ? String(vendor.rating) : '', review: vendor.review ?? '' },
            errors: []
        },
        ratingMax: RATING_MAX,
        availabilityChoices: VENDOR_AVAILABILITY,
        availabilityForm: availabilityForm ?? {
            values: { availability: vendor.availability, hold_until: toIsoDate(vendor.hold_until) },
            errors: []
        },
        proposals,
        proposalStatuses: PROPOSAL_STATUSES,
        proposalForm: proposalForm ?? { values: EMPTY_PROPOSAL, errors: [] },
        inviteForm: inviteForm ?? { values: { email: vendor.email ?? '' }, errors: [] },
        vendorFiles,
        uploadForm: uploadForm ?? { values: { kind: 'contract', note: '', vendor_id: vendor.id }, errors: [] },
        fileKinds: FILE_KINDS,
        fileMaxMb: MAX_FILE_MB,
        noteMax: FILE_NOTE_MAX
    });
};

/** POST /vendors/:id/rating: stars and a note after the wedding. */
const processRating = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const { values, data, errors } = validateRating(req.body);
    if (errors.length > 0) return renderVendorPage(req, res, vendor, { status: 400, ratingForm: { values, errors } });
    await rateVendor(vendor.id, req.wedding.id, data);
    setFlash(req, 'success', 'wrapup.ratingSaved', { name: vendor.name });
    res.redirect(`/vendors/${vendor.id}`);
};

/** POST /vendors/:id/rating/clear: removes the stars and the note. */
const processClearRating = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    await rateVendor(vendor.id, req.wedding.id, { rating: null, review: null });
    setFlash(req, 'success', 'wrapup.ratingCleared', { name: vendor.name });
    res.redirect(`/vendors/${vendor.id}`);
};

/** GET /vendors/:id: the vendor with its contract and payments. */
const showVendor = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    await renderVendorPage(req, res, vendor);
};

const renderContractForm = (req, res, vendor, { status = 200, values, errors = [] }) =>
    res.status(status).render('edit-contract', {
        title: req.t('contract.editTitle', { name: vendor.name }),
        vendor,
        values,
        errors
    });

const showEditContract = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    renderContractForm(req, res, vendor, { values: contractValues(vendor) });
};

const processContract = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const { values, data, errors } = validateContract(req.body);
    if (errors.length > 0) return renderContractForm(req, res, vendor, { status: 400, values, errors });

    await updateContract(vendor.id, req.wedding.id, data, actorOf(req));
    const cleared = Object.values(data).every((value) => value === null);
    setFlash(req, 'success', cleared ? 'contract.cleared' : 'contract.saved', { name: vendor.name });
    res.redirect(`/vendors/${vendor.id}`);
};

const processNewPayment = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const { values, data, errors } = validatePayment(req.body, await vendorFileIds(vendor.id, req.wedding.id));
    if (errors.length > 0) return renderVendorPage(req, res, vendor, { status: 400, paymentForm: { values, errors } });

    if (!(await createPayment(vendor.id, req.wedding.id, data, actorOf(req)))) return next();
    setFlash(req, 'success', 'payments.added', { name: vendor.name });
    res.redirect(`/vendors/${vendor.id}`);
};

/** The day a plan's final payment is due: never in the past, and none without a wedding date. */
const finalDueDate = (wedding, days) => {
    const due = dueDateFrom(toIsoDate(wedding.wedding_date) || null, days);
    const today = weddingToday(wedding);
    return due && due < today ? today : due;
};

/** POST /vendors/:id/payments/plan: a deposit and a final payment from the contract total. */
const processPaymentPlan = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const { values, data, errors } = validatePaymentPlan(req.body);
    const invalid = () => renderVendorPage(req, res, vendor, { status: 400, planForm: { values, errors } });
    if (errors.length > 0) return invalid();

    const outcome = await createPaymentPlan(
        vendor.id,
        req.wedding.id,
        {
            deposit: data.deposit,
            depositLabel: req.t('paymentPlan.depositLabel'),
            depositDue: data.depositDue,
            finalLabel: req.t('paymentPlan.finalLabel'),
            finalDue: finalDueDate(req.wedding, data.finalDays)
        },
        actorOf(req)
    );
    if (!outcome) return next();
    if (outcome === 'deposit_too_large') {
        errors.push({ field: 'deposit', key: 'paymentPlan.depositTooLarge' });
        return invalid();
    }
    if (outcome === 'planned') setFlash(req, 'success', 'paymentPlan.saved', { name: vendor.name });
    else setFlash(req, 'error', 'paymentPlan.nothingLeft', { name: vendor.name });
    res.redirect(`/vendors/${vendor.id}`);
};

const renderEditPayment = async (req, res, payment, { status = 200, values, errors = [] }) => {
    const vendor = await findVendor(payment.vendor_id, req.wedding.id);
    res.status(status).render('edit-payment', {
        title: req.t('payments.editTitle'),
        formAction: `/payments/${payment.id}/edit`,
        vendor,
        files: await findFiles(req.wedding.id, { vendorId: payment.vendor_id }),
        values,
        errors
    });
};

const showEditPayment = async (req, res, next) => {
    const payment = await routePayment(req);
    if (!payment) return next();
    await renderEditPayment(req, res, payment, { values: paymentValues(payment) });
};

const processEditPayment = async (req, res, next) => {
    const payment = await routePayment(req);
    if (!payment) return next();
    const fileIds = await vendorFileIds(payment.vendor_id, req.wedding.id);
    const { values, data, errors } = validatePayment(req.body, fileIds);
    if (errors.length > 0) return renderEditPayment(req, res, payment, { status: 400, values, errors });

    await updatePayment(payment.id, req.wedding.id, data, actorOf(req));
    setFlash(req, 'success', 'payments.saved');
    res.redirect(`/vendors/${payment.vendor_id}`);
};

/** "Mark paid" records today's date (where the wedding is: its time zone); "Mark unpaid" clears it. */
const processPaid = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const paid = req.body.paid === '1';
    const payment = await setPaymentPaid(
        req.params.id,
        req.wedding.id,
        paid ? weddingToday(req.wedding) : null,
        actorOf(req)
    );
    if (!payment) return next();
    setFlash(req, 'success', paid ? 'payments.markedPaid' : 'payments.markedUnpaid');
    res.redirect(`/vendors/${payment.vendor_id}`);
};

const processDeletePayment = async (req, res, next) => {
    const deleted = isUuid(req.params.id) ? await deletePayment(req.params.id, req.wedding.id, actorOf(req)) : null;
    if (!deleted) return next();
    setFlash(req, 'success', 'payments.deleted', { name: deleted.vendor_name });
    res.redirect(`/vendors/${deleted.vendor_id}`);
};

export {
    routeVendor,
    renderVendorPage,
    showVendor,
    processRating,
    processClearRating,
    showEditContract,
    processContract,
    processNewPayment,
    processPaymentPlan,
    showEditPayment,
    processEditPayment,
    processPaid,
    processDeletePayment
};
