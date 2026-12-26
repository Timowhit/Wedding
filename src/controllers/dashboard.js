import { countThanksToSend } from '../models/gifts.js';
import { showVendorHome } from './vendor-home.js';
import { findUpcomingAppointments } from '../models/appointments.js';
import { countOpenDecisions, findDecisionCounts } from '../models/decisions.js';
import { countScheduleItems } from '../models/schedule.js';
import { findMoneySummary, findPaymentsDue } from '../models/payments.js';
import { findNextTasks, findTaskProgress } from '../models/checklist.js';
import { findGuestStats } from '../models/guests.js';
import { findPendingInvitesForEmail } from '../models/invites.js';
import { countTracks } from '../models/music.js';
import { countPhotos } from '../models/inspiration.js';
import { findUnratedBookedVendors, findVendorStats } from '../models/vendors.js';
import { COUNTED_STATUS } from '../constants.js';
import { appTimeZone, timeZoneNames, weddingNow, weddingToday } from '../utils/today.js';
import { countMembers, createWedding, findWeddingForMember, updateWeddingDate } from '../models/weddings.js';
import { switchActiveWedding } from '../middleware/wedding.js';
import { daysUntil, formatCurrency, toIsoDate } from '../utils/format.js';
import { weddingMilestones } from '../utils/milestones.js';
import { setFlash } from '../utils/flash.js';
import { isLocalPath } from '../utils/session.js';
import { isUuid, readText } from '../validators/common.js';
import { extractInviteToken, validateWedding, validateWeddingDate } from '../validators/weddings.js';

const EMPTY_WEDDING = { name: '', wedding_date: '', time_zone: '' };
// The dashboard shows the next few; the appointments page has the rest.
const DASHBOARD_APPOINTMENTS = 3;
// Open tasks listed on the dashboard; the checklist has the rest.
const DASHBOARD_TASKS = 5;

/**
 * Whether the dashboard speaks to a planner about their clients rather than to the couple
 * (REQ-107): in a planner's client wedding, for a planner who is not there as a client. Their own
 * wedding, and the couple in a client wedding, keep the couple's wording. Wording only: what
 * someone may do still comes from their role.
 * @param {{planner_managed: boolean, role: string}} wedding
 * @param {{isPlanner: boolean}} user
 * @returns {boolean}
 */
const speaksToPlanner = (wedding, user) =>
    Boolean(wedding.planner_managed) && user.isPlanner && wedding.role !== 'client';

/**
 * First steps for a new wedding, shown until they are all done. Only steps the member's role
 * can do are listed (viewers see none; inviting is for the owner).
 * @returns {Array<{key: string, href: string, done: boolean}>}
 */
const gettingStartedSteps = (wedding, stats, memberCount, forPlanner) => {
    if (wedding.role === 'viewer') return [];
    const steps = [
        {
            key: forPlanner ? 'onboarding.planner.setDate' : 'onboarding.setDate',
            href: '#wedding-date-form',
            done: Boolean(wedding.wedding_date),
            ownerOnly: true
        },
        { key: 'onboarding.setBudget', href: '/budget', done: stats.budgetLimit > 0 },
        {
            key: forPlanner ? 'onboarding.planner.addGuests' : 'onboarding.addGuests',
            href: '/guests',
            done: stats.guests.total > 0
        },
        {
            key: forPlanner ? 'onboarding.planner.addTasks' : 'onboarding.addTasks',
            href: '/checklist',
            done: stats.tasks.total > 0
        },
        {
            key: forPlanner ? 'onboarding.planner.inviteCouple' : 'onboarding.invitePartner',
            href: '/settings#invite-heading',
            done: memberCount > 1,
            ownerOnly: true
        }
    ];
    return steps
        .filter((step) => !step.ownerOnly || wedding.role === 'owner')
        .map(({ ownerOnly: _owner, ...step }) => step);
};

/**
 * The couple's progress strip (CLD-074): only in a planner's client wedding, and only until the
 * wedding day has passed (the wrap-up card takes over then).
 * @returns {Promise<Array<object>>} Empty when the strip is not shown.
 */
const progressMilestones = async (req, { money, guests, vendors }, weddingIso, today) => {
    if (!req.wedding.planner_managed || (weddingIso && weddingIso < today)) return [];
    const [decisions, scheduleItems] = await Promise.all([
        findDecisionCounts(req.wedding.id),
        countScheduleItems(req.wedding.id)
    ]);
    return weddingMilestones(
        { vendors, decisions, money, guests, scheduleItems },
        { formatMoney: (amount) => formatCurrency(amount, req.lang) }
    );
};

const showDashboard = async (req, res, next) => {
    if (req.wedding.role === 'vendor') return showVendorHome(req, res, next);
    const weddingId = req.wedding.id;
    const today = weddingToday(req.wedding);
    const [
        money,
        paymentsDue,
        guests,
        tasks,
        vendors,
        tracks,
        photos,
        pendingInvites,
        memberCount,
        openDecisions,
        appointments,
        nextTasks
    ] = await Promise.all([
        findMoneySummary(weddingId),
        findPaymentsDue(weddingId, { today }),
        findGuestStats(weddingId),
        findTaskProgress(weddingId),
        findVendorStats(weddingId),
        countTracks(weddingId),
        countPhotos(weddingId),
        findPendingInvitesForEmail(req.session.user.email),
        countMembers(weddingId),
        countOpenDecisions(weddingId),
        findUpcomingAppointments(weddingId, weddingNow(req.wedding), DASHBOARD_APPOINTMENTS),
        findNextTasks(weddingId, DASHBOARD_TASKS)
    ]);
    const stats = {
        budgetLimit: money.limit,
        committed: money.committed,
        owed: money.owed,
        guests,
        tasks,
        vendors,
        tracks,
        photos
    };
    const forPlanner = speaksToPlanner(req.wedding, req.session.user);
    const steps = gettingStartedSteps(req.wedding, stats, memberCount, forPlanner);
    const weddingIso = toIsoDate(req.wedding.wedding_date);
    const milestones = await progressMilestones(req, { money, guests, vendors }, weddingIso, today);
    const wrapUp =
        weddingIso && weddingIso < today
            ? {
                  owed: money.owed,
                  unrated: await findUnratedBookedVendors(weddingId, COUNTED_STATUS),
                  toThank: await countThanksToSend(weddingId)
              }
            : null;

    res.render('dashboard', {
        title: req.t('dashboard.title'),
        forPlanner,
        stats,
        paymentsDue,
        appointments,
        nextTasks,
        today,
        steps: steps.every((step) => step.done) ? [] : steps,
        openDecisions,
        milestones,
        wrapUp,
        archived: Boolean(req.wedding.archived_at),
        daysLeft: daysUntil(req.wedding.wedding_date, today),
        pendingInvites,
        errors: []
    });
};

const processWeddingDate = async (req, res) => {
    const { weddingDate, errors } = validateWeddingDate(req.body);
    if (errors.length > 0) {
        setFlash(req, 'error', 'validation.date');
        return res.redirect('/');
    }
    await updateWeddingDate(req.wedding.id, weddingDate);
    setFlash(req, 'success', weddingDate ? 'dashboard.dateSaved' : 'dashboard.dateCleared');
    res.redirect('/');
};

/** Shown to a logged-in user who belongs to no wedding (e.g. removed from their only one). */
const showWelcome = async (req, res) => {
    const pendingInvites = await findPendingInvitesForEmail(req.session.user.email);
    res.render('welcome', {
        title: req.t('welcome.title'),
        pendingInvites,
        values: { ...EMPTY_WEDDING, name: req.t('wedding.defaultName', { name: req.session.user.name }) },
        errors: [],
        appTimeZone: appTimeZone(),
        timeZones: timeZoneNames()
    });
};

/** Creates another wedding owned by the current user (from /welcome or Settings). */
const processNewWedding = async (req, res) => {
    const { values, data, errors } = validateWedding(req.body);
    if (errors.length > 0) {
        const pendingInvites = await findPendingInvitesForEmail(req.session.user.email);
        return res.status(400).render('welcome', {
            title: req.t('welcome.title'),
            pendingInvites,
            values,
            errors,
            appTimeZone: appTimeZone(),
            timeZones: timeZoneNames()
        });
    }
    const wedding = await createWedding(req.session.user.id, data);
    req.session.activeWeddingId = wedding.id;
    setFlash(req, 'success', 'wedding.created', { name: wedding.name });
    res.redirect('/');
};

/** The wedding switcher in the header. Returns to the page it was used on. */
const processSwitchWedding = async (req, res) => {
    const weddingId = readText(req.body?.wedding_id);
    const wedding = isUuid(weddingId) ? await switchActiveWedding(req, weddingId) : null;
    if (wedding) setFlash(req, 'info', 'wedding.switched', { name: wedding.name });
    else setFlash(req, 'error', 'wedding.notMember');

    // A vendor reaches only a few pages, so they start from the wedding's home.
    if (wedding?.role === 'vendor') return res.redirect('/');
    const returnTo = readText(req.body?.return_to);
    res.redirect(isLocalPath(returnTo) ? returnTo : '/');
};

/**
 * A link from an email to a page of one wedding (CLD-050). When that wedding is already open it
 * goes straight to the page. Otherwise it asks before switching, because a GET from any site
 * could carry this link and must not change the open wedding by itself; the button posts to
 * /wedding/switch with the CSRF token.
 */
const showWeddingLink = async (req, res) => {
    const to = readText(req.query?.to);
    const target = isLocalPath(to) ? to : '/';
    const wedding = isUuid(req.params.id) ? await findWeddingForMember(req.params.id, req.session.user.id) : null;
    if (!wedding) {
        setFlash(req, 'error', 'wedding.notMember');
        return res.redirect('/');
    }
    if (req.session.activeWeddingId === wedding.id) return res.redirect(wedding.role === 'vendor' ? '/' : target);
    res.render('wedding-link', { title: req.t('weddingLink.title'), target: wedding, returnTo: target });
};

/** "Paste an invite link" form: sends the user to that invite's page. */
const processJoinByLink = (req, res) => {
    const token = extractInviteToken(req.body?.invite_link);
    if (!token) {
        setFlash(req, 'error', 'invite.badLink');
        const returnTo = readText(req.body?.return_to);
        return res.redirect(isLocalPath(returnTo) ? returnTo : '/');
    }
    res.redirect(`/invite/${token}`);
};

export {
    showDashboard,
    processWeddingDate,
    showWelcome,
    processNewWedding,
    processSwitchWedding,
    showWeddingLink,
    processJoinByLink
};
