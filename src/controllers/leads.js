import { actorOf } from '../utils/actor.js';
import { foundingDiscountPct } from '../utils/billing.js';
import {
    INQUIRY_DAILY_LIMIT,
    INQUIRY_EMBED_HEIGHT,
    INQUIRY_OPTIONAL_FIELDS,
    LEAD_BULK_DELETE_MAX,
    LEAD_PICKABLE_STAGES,
    LEAD_STAGES
} from '../constants.js';
import { toSessionUser } from '../middleware/auth.js';
import { switchActiveWedding } from '../middleware/wedding.js';
import {
    bookLead,
    createLead,
    deleteFormLeads,
    deleteLead,
    findInquiryForm,
    findLead,
    findLeads,
    setLeadStage,
    updateLead
} from '../models/leads.js';
import { applyWeddingTemplate, findTemplates } from '../models/templates.js';
import { chosenWeddingTemplate } from './templates.js';
import { findUserById } from '../models/users.js';
import { appUrl } from '../utils/app-url.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { todayIso } from '../utils/today.js';
import { isUuid, readChoice, readText } from '../validators/common.js';
import { LEAD_LIMITS, MAX_LEAD_GUESTS, readLeadIds, validateLead } from '../validators/leads.js';
import { INQUIRY_FIELD_LABELS, askedInquiryFields } from '../validators/inquiry.js';

const EMPTY_LEAD = Object.freeze({
    name: '',
    email: '',
    phone: '',
    wedding_date: '',
    guests: '',
    budget: '',
    source: '',
    follow_up_on: '',
    notes: '',
    stage: LEAD_PICKABLE_STAGES[0]
});

/** Booked to a wedding that still exists: the lead is then read-only. */
const isBookedToWedding = (lead) => lead.stage === 'booked' && lead.wedding_id !== null;

/** A lead "Delete selected" may remove (deleteFormLeads applies the same rule in SQL). */
const isBulkDeletable = (lead) => lead.via_form && lead.stage !== 'booked' && !lead.wedding_id;

/** The stage offered when a lead whose wedding was deleted is edited ("booked" is never picked). */
const REOPENED_STAGE = 'contract';

/** A stored lead as the edit form's values. */
const formValues = (lead) => ({
    ...Object.fromEntries(
        Object.keys(EMPTY_LEAD).map((field) => [field, lead[field] === null ? '' : String(lead[field])])
    ),
    stage: LEAD_PICKABLE_STAGES.includes(lead.stage) ? lead.stage : REOPENED_STAGE
});

const formLocals = { stages: LEAD_PICKABLE_STAGES, limits: LEAD_LIMITS, maxGuests: MAX_LEAD_GUESTS };

const renderLeads = async (req, res, { status = 200, leadForm } = {}) => {
    if (req.method === 'POST') res.locals.currentUrl = backTo(req, '/leads');
    const [leads, inquiryForm] = await Promise.all([
        findLeads(req.session.user.id, todayIso()),
        findInquiryForm(req.session.user.id)
    ]);
    res.status(status).render('leads', {
        title: req.t('leads.title'),
        ...formLocals,
        boardStages: LEAD_STAGES,
        isBulkDeletable,
        leadsByStage: new Map(LEAD_STAGES.map((stage) => [stage, leads.filter((lead) => lead.stage === stage)])),
        hasLeads: leads.length > 0,
        // Junk inquiries can be ticked and deleted together; typed-in and booked leads cannot.
        canBulkDelete: leads.some(isBulkDeletable),
        inquiryUrl: inquiryForm.key ? `${appUrl(req)}/inquire/${inquiryForm.key}` : null,
        // HTML for the planner to paste into their own website (CLD-026); shown as text, escaped.
        inquiryEmbedCode: inquiryForm.key
            ? `<iframe src="${appUrl(req)}/inquire/${inquiryForm.key}/embed" title="${req.t('inquiryForm.embedFrameTitle')}" width="100%" height="${INQUIRY_EMBED_HEIGHT}" style="border:0" loading="lazy"></iframe>`
            : null,
        inquiryFull: inquiryForm.todayCount >= INQUIRY_DAILY_LIMIT,
        inquiryOptionalFields: INQUIRY_OPTIONAL_FIELDS,
        inquiryAsked: askedInquiryFields(inquiryForm.fields),
        inquiryFieldLabels: INQUIRY_FIELD_LABELS,
        inquiryLimit: INQUIRY_DAILY_LIMIT,
        leadForm: leadForm ?? { values: EMPTY_LEAD, errors: [] }
    });
};

const renderLead = async (req, res, lead, { status = 200, leadForm } = {}) => {
    res.status(status).render('lead', {
        title: lead.name,
        ...formLocals,
        lead,
        bookedToWedding: isBookedToWedding(lead),
        weddingTemplates: await findTemplates(req.session.user.id, 'wedding'),
        leadForm: leadForm ?? { values: formValues(lead), errors: [] }
    });
};

/** The planner's own lead named in the URL, or null (then the route answers 404). */
const ownLead = async (req) => (isUuid(req.params.id) ? findLead(req.params.id, req.session.user.id) : null);

/** GET /leads: the pipeline, one column per stage. */
const showLeads = (req, res) => renderLeads(req, res);

/** POST /leads: a new lead. */
const processNewLead = async (req, res) => {
    const { values, data, errors } = validateLead(req.body);
    if (errors.length > 0) return renderLeads(req, res, { status: 400, leadForm: { values, errors } });
    await createLead(req.session.user.id, data);
    setFlash(req, 'success', 'leads.added', { name: data.name });
    res.redirect(backTo(req, '/leads'));
};

/** GET /leads/:id: one lead, to edit or book. */
const showLead = async (req, res, next) => {
    const lead = await ownLead(req);
    if (!lead) return next();
    return renderLead(req, res, lead);
};

/** POST /leads/:id/edit */
const processEditLead = async (req, res, next) => {
    const lead = await ownLead(req);
    if (!lead || isBookedToWedding(lead)) return next();
    const { values, data, errors } = validateLead(req.body);
    if (errors.length > 0) return renderLead(req, res, lead, { status: 400, leadForm: { values, errors } });
    if (!(await updateLead(lead.id, req.session.user.id, data))) return next();
    setFlash(req, 'success', 'leads.saved', { name: data.name });
    res.redirect(`/leads/${lead.id}`);
};

/** POST /leads/:id/stage: the "Move to" control on a lead's card. */
const processLeadStage = async (req, res, next) => {
    const stage = readChoice(readText(req.body?.stage), LEAD_PICKABLE_STAGES);
    const lead = stage ? await ownLead(req) : null;
    if (!lead || isBookedToWedding(lead)) return next();
    // "Move" pressed without picking another stage: nothing changed, so nothing to announce.
    if (lead.stage === stage) return res.redirect(backTo(req, '/leads'));
    if (!(await setLeadStage(lead.id, req.session.user.id, stage))) return next();
    setFlash(req, 'success', 'leads.moved', { stage: req.t(`leads.stage.${stage}`) });
    res.redirect(backTo(req, '/leads'));
};

/**
 * POST /leads/:id/book: creates the client wedding from the lead (optionally from one of the
 * planner's wedding templates) and opens it, as "Add a client wedding" does.
 */
const processBookLead = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const userId = req.session.user.id;
    const { template, missing: templateMissing } = await chosenWeddingTemplate(req);
    const booked = await bookLead(req.params.id, userId);
    if (!booked) {
        // A second click or a retry: open the wedding the first one booked instead of a 404.
        const lead = await ownLead(req);
        if (!lead || !isBookedToWedding(lead)) return next();
        await switchActiveWedding(req, lead.wedding_id);
        setFlash(req, 'info', 'leads.alreadyBooked', { name: lead.name });
        return res.redirect('/');
    }
    const { wedding, foundingNumber, weddingDate } = booked;
    // Opened before the template is applied, so a failure there still leaves the new wedding open.
    const refreshed = await findUserById(userId);
    if (refreshed) req.session.user = toSessionUser(refreshed);
    await switchActiveWedding(req, wedding.id);
    if (template)
        await applyWeddingTemplate({ id: wedding.id, wedding_date: weddingDate }, template.items, actorOf(req));

    if (foundingNumber)
        setFlash(req, 'success', 'planner.foundingClaimed', {
            number: foundingNumber,
            pct: foundingDiscountPct(foundingNumber),
            name: wedding.name
        });
    else if (templateMissing) setFlash(req, 'info', 'planner.templateMissing', { name: wedding.name });
    else setFlash(req, 'success', 'leads.booked', { name: wedding.name });
    res.redirect('/');
};

/** POST /leads/:id/delete: the lead only; a wedding booked from it stays. */
const processDeleteLead = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteLead(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'leads.deleted');
    res.redirect('/leads');
};

/** POST /leads/delete-selected: deletes the ticked form inquiries (CLD-027), back to the board. */
const processDeleteSelectedLeads = async (req, res) => {
    const { ids, tooMany } = readLeadIds(req.body?.lead_ids, LEAD_BULK_DELETE_MAX);
    const count = await deleteFormLeads(req.session.user.id, ids);
    if (tooMany) setFlash(req, 'error', 'leads.tooManySelected', { max: LEAD_BULK_DELETE_MAX });
    else if (count === 0) setFlash(req, 'error', 'leads.noneSelected');
    else setFlash(req, 'success', count === 1 ? 'leads.deletedOne' : 'leads.deletedMany', { count });
    res.redirect(backTo(req, '/leads'));
};

export {
    processDeleteSelectedLeads,
    showLeads,
    processNewLead,
    showLead,
    processEditLead,
    processLeadStage,
    processBookLead,
    processDeleteLead
};
