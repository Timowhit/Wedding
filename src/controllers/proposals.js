import { MAX_PROPOSALS_PER_VENDOR, VENDOR_CATEGORIES } from '../constants.js';
import { PG_ERRORS } from '../models/db.js';
import { findFiles } from '../models/files.js';
import {
    acceptProposal,
    createProposal,
    deleteProposal,
    findProposal,
    findVendorComparison,
    setProposalStatus
} from '../models/proposals.js';
import { findVendor, setAvailability } from '../models/vendors.js';
import { actorOf } from '../utils/actor.js';
import { setFlash } from '../utils/flash.js';
import { isUuid, readChoice } from '../validators/common.js';
import { weddingToday } from '../utils/today.js';
import { readProposalStatus, validateAvailability, validateProposal } from '../validators/proposals.js';
import { renderVendorPage, routeVendor } from './payments.js';
import { addBookedVendorTasks } from './vendors.js';
import { withTransaction } from '../models/db.js';

/** The proposal named in the route, if it belongs to the active wedding. */
const routeProposal = (req) => (isUuid(req.params.id) ? findProposal(req.params.id, req.wedding.id) : null);

/** GET /vendors/compare?category=…: one kind of vendor side by side. */
const showComparison = async (req, res, next) => {
    const category = readChoice(req.query.category, VENDOR_CATEGORIES);
    if (!category) return next();
    const vendors = await findVendorComparison(req.wedding.id, category);
    res.render('vendor-compare', {
        title: req.t('compare.title', { category: req.t(`vendorCategory.${category}`) }),
        category,
        vendors,
        today: weddingToday(req.wedding)
    });
};

/** POST /vendors/:id/availability: free on the day, holding it until a date, or not. */
const processAvailability = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const { values, data, errors } = validateAvailability(req.body);
    if (errors.length > 0)
        return renderVendorPage(req, res, vendor, { status: 400, availabilityForm: { values, errors } });
    await setAvailability(vendor.id, req.wedding.id, data);
    setFlash(req, 'success', 'vendor.availabilitySaved', { name: vendor.name });
    res.redirect(`/vendors/${vendor.id}`);
};

/** POST /vendors/:id/proposals: a quote, optionally pointing at one of this vendor's files. */
const processNewProposal = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const files = await findFiles(req.wedding.id, { vendorId: vendor.id });
    const { values, data, errors } = validateProposal(
        req.body,
        files.map((file) => file.id)
    );
    if (errors.length > 0) return renderVendorPage(req, res, vendor, { status: 400, proposalForm: { values, errors } });
    let proposal;
    try {
        proposal = await createProposal(vendor.id, req.wedding.id, data);
    } catch (error) {
        // The file was deleted after the check above: say so rather than show an error page.
        if (error.code !== PG_ERRORS.FOREIGN_KEY_VIOLATION || !data.fileId) throw error;
        const gone = [{ field: 'file_id', key: 'proposals.fileGone' }];
        return renderVendorPage(req, res, vendor, {
            status: 400,
            proposalForm: { values: { ...values, file_id: '' }, errors: gone }
        });
    }
    if (!proposal) {
        const limit = [{ field: 'title', key: 'proposals.limit', vars: { max: MAX_PROPOSALS_PER_VENDOR } }];
        return renderVendorPage(req, res, vendor, { status: 400, proposalForm: { values, errors: limit } });
    }
    setFlash(req, 'success', 'proposals.added', { title: proposal.title });
    res.redirect(`/vendors/${vendor.id}`);
};

/** POST /proposals/:id/status: accepted, declined, or back to received. */
const processProposalStatus = async (req, res, next) => {
    const proposal = await routeProposal(req);
    if (!proposal) return next();
    const status = readProposalStatus(req.body?.status);
    if (!status) {
        const vendor = await findVendor(proposal.vendor_id, req.wedding.id);
        res.locals.flash = { type: 'error', key: 'validation.choice' };
        return renderVendorPage(req, res, vendor, { status: 400 });
    }
    // Booking only on accepting, and only when asked: a quote is not a contract until the couple says so.
    if (status === 'accepted') {
        // The proposal, the booking and the booked vendor's tasks commit together.
        const { accepted, booked } = await withTransaction(async (client) => {
            const done = await acceptProposal(
                proposal.id,
                req.wedding.id,
                { book: req.body?.use_amount === 'on', actor: actorOf(req) },
                client
            );
            const tasks = done?.vendor
                ? await addBookedVendorTasks(req, done.vendor, client)
                : { added: 0, automationFailed: false };
            return { accepted: done, booked: tasks };
        });
        if (accepted?.booked) {
            const tasksAdded = booked.added;
            const vars = { title: proposal.title, amount: res.locals.formatCurrency(proposal.amount) };
            if (booked.automationFailed)
                setFlash(req, 'error', 'automations.failedAfterSave', { name: proposal.title });
            else if (tasksAdded === 0) setFlash(req, 'success', 'proposals.acceptedAndBooked', vars);
            else
                setFlash(
                    req,
                    'success',
                    tasksAdded === 1 ? 'proposals.acceptedAndBookedTaskOne' : 'proposals.acceptedAndBookedTasks',
                    { ...vars, count: tasksAdded }
                );
            return res.redirect(`/vendors/${proposal.vendor_id}`);
        }
    } else {
        await setProposalStatus(proposal.id, req.wedding.id, status);
    }
    setFlash(req, 'success', `proposals.marked.${status}`, { title: proposal.title });
    res.redirect(`/vendors/${proposal.vendor_id}`);
};

/** POST /proposals/:id/delete */
const processDeleteProposal = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const deleted = await deleteProposal(req.params.id, req.wedding.id);
    if (!deleted) return next();
    setFlash(req, 'success', 'proposals.removed', { name: deleted.title });
    res.redirect(`/vendors/${deleted.vendor_id}`);
};

export { showComparison, processAvailability, processNewProposal, processProposalStatus, processDeleteProposal };
