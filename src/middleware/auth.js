import { NOTIFY_KINDS, REMINDER_KINDS, REMINDER_WINDOW_DAYS } from '../constants.js';
import { touchTrial } from '../models/trials.js';
import { findUserById } from '../models/users.js';
import { setFlash } from '../utils/flash.js';

/**
 * Builds the copy of a user kept in the session. Only what pages need; never the password hash.
 * @param {Object} row - A users row with the public columns (see models/users.js).
 * @returns {{id: string, email: string, name: string, avatarUrl: string|null, language: string, accountType: string, isPlanner: boolean, foundingNumber: number|null, foundingPct: number|null, businessName: string|null, themePalette: string, themeMode: string, themeColors: string|null}}
 */
const toSessionUser = (row) => ({
    id: row.id,
    email: row.email,
    name: row.display_name || row.email,
    avatarUrl: row.avatar_url,
    language: row.language,
    accountType: row.account_type,
    isPlanner: row.account_type === 'planner',
    foundingNumber: row.founding_number ?? null,
    foundingPct: row.founding_pct ?? null,
    businessName: row.business_name ?? null,
    themePalette: row.theme_palette,
    themeMode: row.theme_mode,
    themeColors: row.theme_colors ?? null,
    reminderEmails: row.reminder_emails !== false,
    reminderDays: row.reminder_days ?? REMINDER_WINDOW_DAYS,
    reminderFrequency: row.reminder_frequency ?? 'daily',
    reminderKinds: row.reminder_kinds ?? [...REMINDER_KINDS],
    notifyKinds: row.notify_kinds ?? [...NOTIFY_KINDS],
    rsvpEmailMode: row.rsvp_email_mode ?? 'each',
    isTrial: row.is_trial === true,
    trialEndsAt: row.trial_ends_at ?? null,
    plan: row.plan ?? null,
    billingInterval: row.billing_interval ?? null,
    subscriptionStatus: row.subscription_status ?? null,
    currentPeriodEnd: row.current_period_end ?? null,
    cancelAtPeriodEnd: row.cancel_at_period_end === true,
    stripeCustomerId: row.stripe_customer_id ?? null,
    subscriptionId: row.subscription_id ?? null,
    navPrefs: row.nav_prefs ?? {},
    sidebarOpen: row.sidebar_open === true,
    // When Settings > Menu changes show: true straight away, false after a reload, null not asked yet.
    menuLive: typeof row.menu_live === 'boolean' ? row.menu_live : null,
    // Hours a month the planner can work (business view bandwidth), or null when not set.
    monthlyHours: row.monthly_hours ?? null,
    // Whether the planner's assistants may void and delete invoices (CLD-056).
    assistantsVoidInvoices: row.assistants_void_invoices !== false,
    invoiceCurrency: row.invoice_currency ?? 'USD',
    // The planning company they are in (findUserById), or null: {id, name, role, adminPlan, adminStatus}.
    agency: row.agency ?? null
});

/**
 * Re-checks a logged-in session against the database on every request, so a profile change or
 * a deleted account takes effect immediately. The session keeps only a copy of the user; the
 * database row is the source of truth. Costs one primary-key lookup per logged-in request.
 * @type {import('express').RequestHandler}
 */
const refreshSessionUser = async (req, res, next) => {
    const sessionUser = req.session.user;
    if (!sessionUser) return next();

    const current = await findUserById(sessionUser.id);
    if (!current) {
        delete req.session.user;
        delete req.session.activeWeddingId;
        setFlash(req, 'info', 'auth.accountMissing');
        return next();
    }

    req.session.user = toSessionUser(current);
    if (current.is_trial) await touchTrial(current.id); // keeps a trial in use from being deleted
    next();
};

/**
 * Exposes the logged-in user to every view as `user` (or null), and marks a signed-in person's
 * responses `no-store`. Views only read it; access checks always happen in requireLogin and the
 * wedding middleware.
 * @type {import('express').RequestHandler}
 */
const setCurrentUser = (req, res, next) => {
    res.locals.user = req.session.user ?? null;
    // Signed-in pages stay out of the browser cache, so Back after sign-out can't show them.
    // Responses that may be cached (custom colour stylesheets) set their own header.
    if (res.locals.user) res.set('Cache-Control', 'private, no-store');
    next();
};

/**
 * Lets any logged-in user through. Everyone else goes to /login, and GET requests are
 * remembered so the user lands back on that page after logging in.
 * @type {import('express').RequestHandler}
 */
const requireLogin = (req, res, next) => {
    if (req.session.user) return next();

    // Only GET requests can be replayed safely after login; a POST would lose its form data.
    if (req.method === 'GET') req.session.returnTo = req.originalUrl;
    setFlash(req, 'info', 'auth.loginRequired');
    res.redirect('/login');
};

/**
 * Sends already logged-in users away from the login and register pages.
 * @type {import('express').RequestHandler}
 */
const redirectIfLoggedIn = (req, res, next) => {
    if (req.session.user) return res.redirect('/');
    next();
};

/**
 * Sends signed-up users away from the sign-up, login and trial pages. A trial may use them: to
 * sign up (keeping the trial wedding) or to log in to an account it already has.
 * @type {import('express').RequestHandler}
 */
const redirectIfSignedUp = (req, res, next) => {
    if (req.session.user && !req.session.user.isTrial) return res.redirect('/');
    next();
};

/**
 * Things a trial can't do until it signs up (inviting people, uploading files, a password):
 * it is sent to the sign-up form with a note.
 * @type {import('express').RequestHandler}
 */
const requireRealAccount = (req, res, next) => {
    if (!req.session.user?.isTrial) return next();
    setFlash(req, 'info', 'trial.signUpFirst');
    res.redirect('/register');
};

/**
 * Planner accounts only. Anyone else gets the 404 page, as if the page did not exist.
 * Must run after requireLogin.
 * @type {import('express').RequestHandler}
 */
const requirePlanner = (req, res, next) => {
    if (req.session.user?.isPlanner) return next();
    next('router');
};

export {
    requirePlanner,
    toSessionUser,
    refreshSessionUser,
    setCurrentUser,
    requireLogin,
    redirectIfLoggedIn,
    redirectIfSignedUp,
    requireRealAccount
};
