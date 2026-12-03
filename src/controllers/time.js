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
import { NOTE_MAX, validateHourlyRate, validateTimeEntry } from '../validators/time.js';

const ALL_MONTHS = 'all';
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The month shown: YYYY-MM, "all", or this month when absent or not a month. */
const readMonth = (value) => (value === ALL_MONTHS || MONTH.test(value ?? '') ? value : todayIso().slice(0, 7));

/** The filters of the page a form was sent from (its return_to), for a re-rendered form. */
const filtersSentFrom = (req) => Object.fromEntries(new URL(backTo(req, '/time'), 'http://local').searchParams);

/**
 * @param {{status?: number, entryForm?: object, rateForm?: {weddingId: string, values: object, errors: Array}, filterSource?: object}} [options]
 *   filterSource: where the list filters come from (the query, or a failed form's hidden fields).
 */
const renderTime = async (req, res, { status = 200, entryForm, rateForm = null, filterSource = req.query } = {}) => {
    const userId = req.session.user.id;
    const weddings = await findTimeWeddings(userId);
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
        entryForm: entryForm ?? {
            values: {
                wedding_id:
                    loggable.find((w) => w.id === filters.wedding)?.id ?? activeWedding?.id ?? loggable[0]?.id ?? '',
                worked_on: todayIso(),
                hours: '',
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
    const weddings = await findTimeWeddings(req.session.user.id);
    const { values, data, errors } = validateTimeEntry(
        req.body,
        weddings.filter((wedding) => wedding.member).map((wedding) => wedding.id)
    );
    if (errors.length === 0 && (await createTimeEntry(req.session.user.id, data))) {
        setFlash(req, 'success', 'time.logged');
        return res.redirect(backTo(req, '/time'));
    }
    // Valid, but no longer one of theirs (removed from the wedding meanwhile).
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

export { showTime, processNewTimeEntry, processDeleteTimeEntry, processHourlyRate };
