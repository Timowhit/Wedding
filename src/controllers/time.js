import { AGENCY_ROLE_RANK, COST_CODE_NAME_MAX, MAX_COST_CODES_PER_OWNER } from '../constants.js';
import {
    createCompanyCostCode,
    createPersonalCostCode,
    deleteCostCode,
    findCostCodes,
    updateCostCode
} from '../models/cost-codes.js';
import { PG_ERRORS } from '../models/db.js';
import {
    createTimeEntry,
    deleteTimeEntry,
    findTimeEntries,
    findTimeMonths,
    findTimeTotals,
    findTimeWeddings,
    setHourlyRate
} from '../models/time.js';
import { setFlash } from '../utils/flash.js';
import { backTo } from '../utils/redirect.js';
import { todayIso } from '../utils/today.js';
import { isUuid, readChoice } from '../validators/common.js';
import { NOTE_MAX, validateCostCode, validateHourlyRate, validateTimeEntry } from '../validators/time.js';

const ALL_MONTHS = 'all';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The month shown: YYYY-MM, "all", or this month when absent or not a month. */
const readMonth = (value) => (value === ALL_MONTHS || MONTH.test(value ?? '') ? value : todayIso().slice(0, 7));

/** The filters of the page a form was sent from (its return_to), for a re-rendered form. */
const filtersSentFrom = (req) => Object.fromEntries(new URL(backTo(req, '/time'), 'http://local').searchParams);

/** Whether the signed-in person administers a planning company (and so writes its cost codes). */
const isAgencyAdmin = (req) => (AGENCY_ROLE_RANK[req.session.user?.agency?.role] ?? 0) >= AGENCY_ROLE_RANK.admin;

/**
 * @param {{status?: number, entryForm?: object, rateForm?: {weddingId: string, values: object, errors: Array}, codeForm?: {owner: string, id: string|null, values: object, errors: Array}, filterSource?: object}} [options]
 *   filterSource: where the list filters come from (the query, or a failed form's hidden fields).
 *   codeForm: a cost code form that failed: a new one (id null) or an existing one, personal or company.
 */
const renderTime = async (
    req,
    res,
    { status = 200, entryForm, rateForm = null, codeForm = null, filterSource = req.query } = {}
) => {
    const userId = req.session.user.id;
    const [weddings, costCodes] = await Promise.all([findTimeWeddings(userId), findCostCodes(userId)]);
    // A re-rendered form goes back where it came from, not to the bare URL it was posted to.
    if (req.method === 'POST') res.locals.currentUrl = backTo(req, '/time');
    const filters = {
        wedding: readChoice(
            filterSource.wedding,
            weddings.map((wedding) => wedding.id)
        ),
        month: readMonth(filterSource.month)
    };
    const query = { weddingId: filters.wedding, month: filters.month === ALL_MONTHS ? null : filters.month };
    const [entries, totals, months] = await Promise.all([
        findTimeEntries(userId, query),
        findTimeTotals(userId, query),
        findTimeMonths(userId)
    ]);
    const thisMonth = todayIso().slice(0, 7);
    // The month picker: this month, every month with entries, and the one shown.
    const monthOptions = [...new Set([thisMonth, filters.month, ...months])]
        .filter((month) => month !== ALL_MONTHS)
        .sort()
        .reverse();
    const loggable = weddings.filter((wedding) => wedding.member);
    const activeWedding = loggable.find((wedding) => wedding.id === req.wedding?.id);
    res.status(status).render('time', {
        title: req.t('time.title'),
        weddings,
        loggable,
        entries,
        totals,
        totalMinutes: totals.reduce((sum, row) => sum + row.minutes, 0),
        filters,
        monthOptions,
        allMonths: ALL_MONTHS,
        noteMax: NOTE_MAX,
        rateForm,
        companyCodes: costCodes.filter((code) => code.owner === 'company'),
        myCodes: costCodes.filter((code) => code.owner === 'me'),
        companyName: req.session.user.agency?.name ?? null,
        canWriteCompanyCodes: isAgencyAdmin(req),
        codeNameMax: COST_CODE_NAME_MAX,
        codeForm,
        entryForm: entryForm ?? {
            values: {
                wedding_id:
                    loggable.find((w) => w.id === filters.wedding)?.id ?? activeWedding?.id ?? loggable[0]?.id ?? '',
                worked_on: todayIso(),
                hours: '',
                cost_code_id: '',
                note: ''
            },
            errors: []
        }
    });
};

/** GET /time: the planner's hours, by month and wedding. */
const showTime = (req, res) => renderTime(req, res);

/** POST /time: logs time on one of the planner's weddings. */
const processNewTimeEntry = async (req, res) => {
    const [weddings, costCodes] = await Promise.all([
        findTimeWeddings(req.session.user.id),
        findCostCodes(req.session.user.id)
    ]);
    const { values, data, errors } = validateTimeEntry(
        req.body,
        weddings.filter((wedding) => wedding.member).map((wedding) => wedding.id),
        costCodes.map((code) => code.id)
    );
    if (errors.length === 0 && (await createTimeEntry(req.session.user.id, data))) {
        setFlash(req, 'success', 'time.logged');
        return res.redirect(backTo(req, '/time'));
    }
    // Valid, but no longer one of theirs (removed from the wedding or company, or the code
    // deleted, meanwhile).
    if (errors.length === 0) errors.push({ field: 'wedding_id', key: 'time.pickWedding' });
    return renderTime(req, res, { status: 400, entryForm: { values, errors }, filterSource: filtersSentFrom(req) });
};

/** POST /time/:id/delete: one of the planner's own entries. */
const processDeleteTimeEntry = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteTimeEntry(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'time.deleted');
    res.redirect(backTo(req, '/time'));
};

/** POST /time/rates: the planner's hourly rate on one wedding (blank clears it). */
const processHourlyRate = async (req, res, next) => {
    if (!isUuid(req.body?.wedding_id)) return next();
    const { values, data, errors } = validateHourlyRate(req.body);
    if (errors.length > 0) {
        const known = (await findTimeWeddings(req.session.user.id)).some((w) => w.id === req.body.wedding_id);
        if (!known) return next();
        return renderTime(req, res, {
            status: 400,
            rateForm: { weddingId: req.body.wedding_id, values, errors },
            filterSource: filtersSentFrom(req)
        });
    }
    if (!(await setHourlyRate(req.session.user.id, req.body.wedding_id, data.rate))) return next();
    setFlash(req, 'success', data.rate === null ? 'time.rateCleared' : 'time.rateSaved');
    res.redirect(backTo(req, '/time'));
};

/** Re-renders the time page with a failed cost code form. */
const renderCodeError = (req, res, codeForm) =>
    renderTime(req, res, { status: 400, codeForm, filterSource: filtersSentFrom(req) });

/** Saves a cost code, turning a name the owner already uses into a form error. */
const saveCode = async (save) => {
    try {
        return { saved: await save() };
    } catch (error) {
        if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
        return { taken: true };
    }
};

/**
 * POST /time/codes (personal) and /agency/codes (the company's, administrator only): adds a
 * service with its hourly rate.
 * @param {'me'|'company'} owner
 * @returns {import('express').RequestHandler}
 */
const processNewCostCode = (owner) => async (req, res) => {
    const { values, data, errors } = validateCostCode(req.body);
    if (errors.length > 0) return renderCodeError(req, res, { owner, id: null, values, errors });
    const create = owner === 'company' ? createCompanyCostCode : createPersonalCostCode;
    const { saved, taken } = await saveCode(() => create(req.session.user.id, data));
    if (!saved) {
        const error = taken
            ? { field: 'name', key: 'time.codeNameTaken' }
            : { field: 'name', key: 'time.codeLimit', vars: { max: MAX_COST_CODES_PER_OWNER } };
        return renderCodeError(req, res, { owner, id: null, values, errors: [error] });
    }
    setFlash(req, 'success', 'time.codeSaved', { name: data.name });
    res.redirect(backTo(req, '/time'));
};

/**
 * POST /time/codes/:id/edit and /agency/codes/:id/edit: renames or re-prices a code. Time
 * already logged keeps the name and rate it was logged at; the hourly rates per wedding do not change.
 * @param {'me'|'company'} owner
 * @returns {import('express').RequestHandler}
 */
const processEditCostCode = (owner) => async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const id = req.params.id;
    const { values, data, errors } = validateCostCode(req.body);
    if (errors.length > 0) {
        const known = (await findCostCodes(req.session.user.id)).some((c) => c.id === id && c.owner === owner);
        if (!known) return next();
        return renderCodeError(req, res, { owner, id, values, errors });
    }
    const { saved, taken } = await saveCode(() => updateCostCode(req.session.user.id, owner, id, data));
    if (taken)
        return renderCodeError(req, res, { owner, id, values, errors: [{ field: 'name', key: 'time.codeNameTaken' }] });
    if (!saved) return next();
    setFlash(req, 'success', 'time.codeSaved', { name: data.name });
    res.redirect(backTo(req, '/time'));
};

/**
 * POST /time/codes/:id/delete and /agency/codes/:id/delete. Time already logged with the code
 * keeps its name and rate.
 * @param {'me'|'company'} owner
 * @returns {import('express').RequestHandler}
 */
const processDeleteCostCode = (owner) => async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteCostCode(req.session.user.id, owner, req.params.id))) return next();
    setFlash(req, 'success', 'time.codeDeleted');
    res.redirect(backTo(req, '/time'));
};

export {
    showTime,
    processNewTimeEntry,
    processDeleteTimeEntry,
    processHourlyRate,
    processNewCostCode,
    processEditCostCode,
    processDeleteCostCode
};
