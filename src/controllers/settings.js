import { appUrl } from '../utils/app-url.js';
import { createHandoverInvite, createInvite, deleteInvite, findInvitesForWedding } from '../models/invites.js';
import {
    findPasswordHash,
    findSettingsLayout,
    setReminderPreferences,
    updateAppearance,
    updateBusiness,
    updateEmail,
    updatePasswordHash,
    updateProfile,
    updateSettingsLayout,
    upgradeToPlanner
} from '../models/users.js';
import {
    CUSTOM_BACKGROUNDS,
    DEFAULT_MONTHLY_HOURS,
    MONTHLY_HOURS_MAX,
    PALETTES,
    REMINDER_DAY_CHOICES,
    REMINDER_FREQUENCIES,
    REMINDER_KINDS,
    INVOICE_CURRENCIES,
    VENDOR_TASK_TEXT_MAX,
    VENDOR_TASK_DAYS_MAX,
    SETTINGS_CARD_TITLES,
    SETTINGS_SECTIONS,
    THEME_MODES,
    RSVP_EMAIL_MODES
} from '../constants.js';
import { buildSettingsLayout } from '../utils/settings-layout.js';
import {
    SETTINGS_LAYOUT_LIMITS,
    normaliseSettingsLayout,
    settingsCardWidths,
    validateSettingsLayout
} from '../validators/settings-layout.js';
import { foldPalette, parseColorsKey, resolveTheme } from '../themes.js';
import {
    assignableRoles,
    deleteWedding,
    findMembers,
    removeMember,
    updateMemberRole,
    updateWedding
} from '../models/weddings.js';
import { toSessionUser } from '../middleware/auth.js';
import { isEmailConfigured, sendInBackground, sendInviteEmail } from '../services/email.js';
import { findConnectedAccount } from '../models/stripe-connect.js';
import { isConnectConfigured } from '../services/stripe.js';
import { notifyEmailChanged } from '../services/notifications.js';
import { PG_ERRORS } from '../models/db.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { appTimeZone, timeZoneNames } from '../utils/today.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import {
    validateAppearance,
    validateBusiness,
    validateDeleteAccount,
    validateEmailChange,
    validatePasswordChange,
    validateProfile
} from '../validators/auth.js';
import { deleteAccount } from '../models/accounts.js';
import { findVendorTaskPrefs, setVendorTaskPrefs } from '../models/users.js';
import { validateVendorTaskPrefs } from '../validators/vendor-tasks.js';
import { vendorTaskSettings } from '../utils/vendor-tasks.js';
import { findShareableColleagues, shareWeddingWithColleague } from '../models/agencies.js';
import { hasFeature } from '../utils/billing.js';
import { isUuid, readText } from '../validators/common.js';
import { renderVendorPage, routeVendor } from './payments.js';
import { validateReminderPreferences } from '../validators/reminders.js';
import { notifyKindsFor, validateNotifyKinds } from '../validators/notifications.js';
import { setNotifyPrefs } from '../models/notifications.js';
import { isLocalPath, regenerateSession } from '../utils/session.js';
import { navContext, navItemsFor } from '../utils/nav.js';
import {
    readAssignableRole,
    validateHandover,
    validateDeleteWedding,
    validateInvite,
    validateVendorInvite,
    validateWedding
} from '../validators/weddings.js';

/** @returns {string} The full invite URL for a token. */
const inviteUrlFor = (req, token) => new URL(`/invite/${token}`, appUrl(req)).href;

/** The link of an invite created on the previous request, shown once so the owner can copy it. */
const takeCreatedInviteUrl = (req) => {
    const url = req.session.createdInviteUrl ?? null;
    delete req.session.createdInviteUrl;
    return url;
};

// What the custom colour pickers start from before someone has saved their own: the Rose palette.
const DEFAULT_CUSTOM_COLORS = 'a85a73-5a7a60-b8862b-n';

/** The appearance form's values from the session user, custom colours included. */
const appearanceValues = (user) => {
    const colors = parseColorsKey(user.themeColors) ?? parseColorsKey(DEFAULT_CUSTOM_COLORS);
    // A retired palette shows as its successor, so one choice is always selected.
    return { palette: foldPalette(user.themePalette) ?? user.themePalette, mode: user.themeMode, ...colors };
};

/** Which card each form on the page belongs to, so a mistake in it opens that card's section. */
const FORM_CARDS = Object.freeze({
    wedding: 'details',
    invite: 'invite',
    handover: 'invite',
    profile: 'profile',
    email: 'profile',
    password: 'password',
    reminders: 'reminders',
    vendorTasks: 'vendorTasks',
    appearance: 'appearance',
    business: 'business',
    delete: 'delete',
    deleteAccount: 'deleteAccount'
});

/**
 * The Settings cards this person can use here, in no particular order (the page and the arrange
 * form show only these). Mirrors who may use each card's forms; the routes still enforce it.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {string[]}
 */
const availableCards = (req, res) => {
    const { wedding } = req;
    const user = req.session.user;
    const inWedding = Boolean(wedding) && res.locals.isVendor !== true;
    const isOwner = wedding?.role === 'owner';
    const usable = {
        details: inWedding,
        members: inWedding,
        invite: inWedding && isOwner,
        delete: Boolean(wedding) && isOwner,
        leave: Boolean(wedding) && !isOwner,
        profile: true,
        password: true,
        becomePlanner: !user.isPlanner,
        // Trials are cleared on their own (cleanup-trials); the route refuses them too.
        deleteAccount: !user.isTrial,
        reminders: true,
        notifications: true,
        // Vendors are never the ones booking vendors.
        vendorTasks: res.locals.isVendor !== true,
        appearance: true,
        // Nothing to arrange for a vendor in this wedding (their menu is fixed).
        menu: navItemsFor(navContext(res.locals)).length > 0,
        business: user.isPlanner,
        weddings: (res.locals.weddings ?? []).length > 0
    };
    return Object.keys(usable).filter((id) => usable[id]);
};

/** The arrange form's values for an arrangement: positions counted from 1, chosen widths ('' = default). */
const layoutFormValues = (layout, widths) => ({
    sections: Object.fromEntries(layout.map((section, index) => [section.id, { order: String(index + 1) }])),
    cards: Object.fromEntries(
        layout.flatMap((section) =>
            section.cards.map((card, index) => [
                card,
                { section: section.id, order: String(index + 1), width: String(widths[card] ?? '') }
            ])
        )
    )
});

/**
 * After a card's form is handled: back to Settings at that card (`#card-<id>`), its section open.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {string} card - A Settings card id (SETTINGS_CARD_TITLES).
 */
const backToCard = (req, res, card) => {
    req.session.settingsCard = card;
    res.redirect(`/settings#card-${card}`);
};

// Shared client weddings (CLD-018): the owner of a planner wedding, covered by an Agency plan,
// may add colleagues from their company as co-planners.
const canShareWithColleagues = (req) =>
    req.wedding?.role === 'owner' &&
    req.wedding.planner_managed &&
    Boolean(req.planAccess) &&
    hasFeature(req.planAccess, 'team');

/**
 * Renders the settings page. Every form on the page can be re-rendered with its own errors;
 * `forms` holds the values/errors for each one.
 */
const renderSettings = async (req, res, { status = 200, forms = {} } = {}) => {
    // A planner may have no wedding yet; then only the account sections are shown.
    const wedding = req.wedding;
    const isOwner = wedding?.role === 'owner';
    const [members, invites, passwordHash, storedLayout, colleagues, vendorTaskPrefs, connectedAccount] =
        await Promise.all([
            wedding && wedding.role !== 'vendor' ? findMembers(wedding.id) : [],
            isOwner ? findInvitesForWedding(wedding.id) : [],
            findPasswordHash(req.session.user.id),
            findSettingsLayout(req.session.user.id),
            canShareWithColleagues(req) ? findShareableColleagues(req.session.user.id, wedding.id) : [],
            forms.vendorTasks ? null : findVendorTaskPrefs(req.session.user.id),
            req.session.user.isPlanner ? findConnectedAccount(req.session.user.id) : null
        ]);
    const layout = buildSettingsLayout({ prefs: storedLayout, available: availableCards(req, res) });
    const chosenWidths = normaliseSettingsLayout(storedLayout).widths;
    // Every section starts folded, except one holding a form that needs fixing, or the card just
    // saved (read once), so the page comes back where the person was, with or without JavaScript.
    const savedCard = req.session.settingsCard;
    delete req.session.settingsCard;
    const cardsToOpen = Object.entries(forms)
        .filter(([name, form]) => FORM_CARDS[name] && form.errors?.length > 0)
        .map(([name]) => FORM_CARDS[name]);
    if (savedCard) cardsToOpen.push(savedCard);
    const openSections = layout
        .filter((section) => section.cards.some((card) => cardsToOpen.includes(card)))
        .map((section) => section.id);

    res.status(status).render('settings', {
        layout,
        openSections,
        layoutForm: forms.layout ?? { values: layoutFormValues(layout, chosenWidths), errors: [] },
        layoutLimits: SETTINGS_LAYOUT_LIMITS,
        cardWidths: settingsCardWidths({ widths: chosenWidths }),
        cardTitles: SETTINGS_CARD_TITLES,
        sectionIds: SETTINGS_SECTIONS.map((section) => section.id),
        title: req.t('settings.title'),
        members,
        colleagues,
        invites: invites.map((invite) => ({ ...invite, url: inviteUrlFor(req, invite.token) })),
        hasPassword: Boolean(passwordHash),
        emailEnabled: isEmailConfigured(),
        weddingForm: forms.wedding ?? {
            values: {
                name: wedding?.name ?? '',
                wedding_date: toIsoDate(wedding?.wedding_date),
                time_zone: wedding?.time_zone ?? ''
            },
            errors: []
        },
        appTimeZone: appTimeZone(),
        timeZones: timeZoneNames(),
        profileForm: forms.profile ?? {
            values: { display_name: req.session.user.name, language: req.session.user.language },
            errors: []
        },
        passwordForm: forms.password ?? { errors: [] },
        emailForm: forms.email ?? { values: { email: '' }, errors: [] },
        deleteAccountForm: forms.deleteAccount ?? { values: { confirm_email: '' }, errors: [] },
        remindersForm: forms.reminders ?? {
            values: {
                on: req.session.user.reminderEmails,
                days: String(req.session.user.reminderDays),
                frequency: req.session.user.reminderFrequency,
                kinds: req.session.user.reminderKinds
            },
            errors: []
        },
        notifyForm: { values: { kinds: req.session.user.notifyKinds, rsvpMode: req.session.user.rsvpEmailMode } },
        notifyKinds: notifyKindsFor(req.session.user.isPlanner),
        connectedAccount,
        connectEnabled: isConnectConfigured(),
        vendorTasksForm: forms.vendorTasks ?? { values: vendorTaskValues(vendorTaskPrefs), errors: [] },
        vendorTaskTextMax: VENDOR_TASK_TEXT_MAX,
        vendorTaskDaysMax: VENDOR_TASK_DAYS_MAX,
        vendorTaskDefaults: vendorTaskSettings(null),
        rsvpEmailModes: RSVP_EMAIL_MODES,
        reminderDayChoices: REMINDER_DAY_CHOICES,
        reminderFrequencies: REMINDER_FREQUENCIES,
        reminderKinds: REMINDER_KINDS,
        palettes: PALETTES,
        themeModes: THEME_MODES,
        customBackgrounds: CUSTOM_BACKGROUNDS,
        appearanceForm: forms.appearance ?? { values: appearanceValues(req.session.user), errors: [] },
        businessForm: forms.business ?? {
            values: {
                business_name: req.session.user.businessName ?? '',
                monthly_hours: req.session.user.monthlyHours === null ? '' : String(req.session.user.monthlyHours),
                assistants_void_invoices: req.session.user.assistantsVoidInvoices,
                invoice_currency: req.session.user.invoiceCurrency ?? INVOICE_CURRENCIES[0]
            },
            errors: []
        },
        defaultMonthlyHours: DEFAULT_MONTHLY_HOURS,
        monthlyHoursMax: MONTHLY_HOURS_MAX,
        invoiceCurrencies: INVOICE_CURRENCIES,
        inviteForm: forms.invite ?? { values: { email: '', role: 'editor' }, errors: [] },
        handoverForm: forms.handover ?? { values: { email: '' }, errors: [] },
        deleteForm: forms.delete ?? { values: { confirm_name: '' }, errors: [] },
        inviteRoles: wedding ? assignableRoles(wedding) : [],
        createdInviteUrl: takeCreatedInviteUrl(req)
    });
};

const showSettings = (req, res) => renderSettings(req, res);

const processWeddingDetails = async (req, res) => {
    const { values, data, errors } = validateWedding(req.body);
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { wedding: { values, errors } } });

    const updated = await updateWedding(req.wedding.id, data);
    if (!updated) throw new Error('Active wedding disappeared during update');
    setFlash(req, 'success', 'settings.weddingSaved');
    backToCard(req, res, 'details');
};

/**
 * Whether the request is an auto-save from a settings form (public/js/autosave.js), which asks for
 * JSON: `{ saved: true }`, or a 400 with `{ saved: false, errors: [message, ...] }`.
 */
const wantsJson = (req) => req.accepts(['html', 'json']) === 'json';

/** The 400 answer to an auto-save whose values need fixing: the messages, translated. */
const autosaveErrors = (req, res, errors) =>
    res.status(400).json({ saved: false, errors: errors.map((error) => req.t(error.key, error.vars)) });

/** Name and language. Auto-saves; a new language asks the page to load again in it. */
const processProfile = async (req, res) => {
    const { values, data, errors } = validateProfile(req.body);
    if (errors.length > 0) {
        if (wantsJson(req)) return autosaveErrors(req, res, errors);
        return renderSettings(req, res, { status: 400, forms: { profile: { values, errors } } });
    }

    const previousLanguage = req.session.user.language;
    const updated = await updateProfile(req.session.user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    req.session.language = updated.language;
    if (wantsJson(req)) return res.json({ saved: true, reload: updated.language !== previousLanguage });
    setFlash(req, 'success', 'settings.profileSaved');
    backToCard(req, res, 'profile');
};

/**
 * POST /settings/email: changes the sign-in email, confirmed with the current password (an account
 * that signs in only with Google sets a password first). The old address is told about the change.
 */
const processEmail = async (req, res) => {
    const user = req.session.user;
    const currentHash = await findPasswordHash(user.id);
    const { values, currentPassword, errors } = validateEmailChange(req.body);
    if (!currentHash) errors.unshift({ field: 'email', key: 'settings.emailNeedsPassword' });
    if (errors.length === 0 && values.email === user.email) errors.push({ field: 'email', key: 'settings.emailSame' });
    if (errors.length === 0 && !(await verifyPassword(currentPassword, currentHash))) {
        errors.push({ field: 'current_password', key: 'settings.wrongPassword' });
    }
    if (errors.length > 0) {
        // A 401 lets the password rate limiter count wrong guesses (it skips successful requests).
        const status = errors.some((e) => e.key === 'settings.wrongPassword') ? 401 : 400;
        return renderSettings(req, res, { status, forms: { email: { values, errors } } });
    }

    let updated;
    try {
        updated = await updateEmail(user.id, values.email);
    } catch (err) {
        if (err.code !== PG_ERRORS.UNIQUE_VIOLATION) throw err;
        return renderSettings(req, res, {
            status: 409,
            forms: { email: { values, errors: [{ field: 'email', key: 'auth.emailTaken' }] } }
        });
    }
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    sendInBackground(() => notifyEmailChanged(updated, user.email, updated.email));
    setFlash(req, 'success', 'settings.emailSaved');
    backToCard(req, res, 'profile');
};

const processPassword = async (req, res) => {
    const currentHash = await findPasswordHash(req.session.user.id);
    const { currentPassword, newPassword, errors } = validatePasswordChange(req.body, Boolean(currentHash));
    if (errors.length === 0 && currentHash && !(await verifyPassword(currentPassword, currentHash))) {
        errors.push({ field: 'current_password', key: 'settings.wrongPassword' });
    }
    if (errors.length > 0) {
        // A 401 lets the password rate limiter count wrong guesses (it skips successful requests).
        const status = errors.some((e) => e.key === 'settings.wrongPassword') ? 401 : 400;
        return renderSettings(req, res, { status, forms: { password: { errors } } });
    }

    await updatePasswordHash(req.session.user.id, await hashPassword(newPassword));
    setFlash(req, 'success', 'settings.passwordSaved');
    backToCard(req, res, 'password');
};

/** Reminder email choices (see services/reminders.js). An unticked checkbox sends nothing. */
const processReminders = async (req, res) => {
    const user = req.session.user;
    const { values, data, errors } = validateReminderPreferences(req.body, {
        days: user.reminderDays,
        frequency: user.reminderFrequency,
        kinds: user.reminderKinds
    });
    if (errors.length > 0) {
        if (wantsJson(req)) return autosaveErrors(req, res, errors);
        return renderSettings(req, res, { status: 400, forms: { reminders: { values, errors } } });
    }
    const updated = await setReminderPreferences(user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    if (wantsJson(req)) return res.json({ saved: true });
    setFlash(req, 'success', updated.reminder_emails ? 'settings.remindersOn' : 'settings.remindersOff');
    backToCard(req, res, 'reminders');
};

/** POST /settings/notifications: which event emails (new inquiry, RSVP, answered decision) arrive. */
const processNotifications = async (req, res) => {
    const user = req.session.user;
    const { data } = validateNotifyKinds(req.body, {
        current: user.notifyKinds,
        currentRsvpMode: user.rsvpEmailMode,
        isPlanner: user.isPlanner
    });
    const saved = await setNotifyPrefs(user.id, data);
    if (!saved) throw new Error('Current user disappeared during update');
    req.session.user = { ...user, notifyKinds: saved.kinds, rsvpEmailMode: saved.rsvpMode };
    if (wantsJson(req)) return res.json({ saved: true });
    setFlash(req, 'success', 'notify.saved');
    backToCard(req, res, 'notifications');
};

/**
 * The booked-vendor tasks form's values from what is saved: each task's box, and its own wording
 * and days, left empty where the standard ones apply (the form shows those as placeholders).
 * @param {object|null} prefs - users.vendor_task_prefs.
 * @returns {object}
 */
const vendorTaskValues = (prefs) =>
    Object.fromEntries(
        vendorTaskSettings(prefs).map(({ key, on, text }) => {
            const days = prefs?.[key]?.days;
            return [key, { on, text: text ?? '', days: Number.isInteger(days) ? String(days) : '' }];
        })
    );

/**
 * POST /settings/vendor-tasks: the person's own version of the tasks added when a vendor is booked
 * (CLD-051): turn each off, reword it or move its day. Applies to weddings they own; an explicit
 * Save, since the tasks land on checklists everyone in those weddings sees.
 */
const processVendorTasks = async (req, res) => {
    const { values, data, errors } = validateVendorTaskPrefs(req.body);
    if (errors.length > 0) {
        return renderSettings(req, res, { status: 400, forms: { vendorTasks: { values, errors } } });
    }
    const saved = await setVendorTaskPrefs(req.session.user.id, data);
    if (!saved) throw new Error('Current user disappeared during update');
    setFlash(req, 'success', 'vendorTaskPrefs.saved');
    backToCard(req, res, 'vendorTasks');
};

/**
 * POST /vendors/:id/invite (owner): gives a vendor their own access, linked to this vendor entry.
 * Always a personal, one-use invite (never a share link): the email is required.
 */
const processVendorInvite = async (req, res, next) => {
    const vendor = await routeVendor(req);
    if (!vendor) return next();
    const members = await findMembers(req.wedding.id);
    const { values, data, errors } = validateVendorInvite(req.body, {
        ownEmail: req.session.user.email,
        memberEmails: members.map((member) => member.email)
    });
    if (errors.length > 0) return renderVendorPage(req, res, vendor, { status: 400, inviteForm: { values, errors } });

    const invite = await createInvite(req.wedding.id, req.session.user.id, {
        email: data.email,
        role: 'vendor',
        vendorId: vendor.id
    });
    const url = inviteUrlFor(req, invite.token);
    let sent = false;
    try {
        sent = await sendInviteEmail({
            to: invite.invited_email,
            inviteUrl: url,
            subject: req.t('email.inviteSubject', { inviter: req.session.user.name, wedding: req.wedding.name }),
            lines: [
                req.t('email.inviteIntro', { inviter: req.session.user.name, wedding: req.wedding.name }),
                req.t('email.inviteVendor', { vendor: vendor.name }),
                req.t('email.inviteExpiry')
            ],
            buttonLabel: req.t('email.inviteButton'),
            weddingId: req.wedding.id
        });
    } catch (err) {
        console.error('Invite email failed:', err.message);
    }
    if (!sent) req.session.createdInviteUrl = url;
    setFlash(req, sent ? 'success' : 'info', sent ? 'settings.inviteSent' : 'settings.inviteCreatedCopyLink', {
        email: invite.invited_email
    });
    // A link to copy shows at the top of the page; a sent invite is listed in its card.
    if (!sent) return res.redirect('/settings');
    backToCard(req, res, 'invite');
};

/**
 * Saves the appearance form. The settings page saves itself with fetch as you change it; those
 * requests ask for JSON and get the theme back, plus whether it is what this page shows (inside a
 * wedding with its own colours or a planner's brand, the personal choice applies elsewhere).
 */
const processAppearance = async (req, res) => {
    const { values, data, errors } = validateAppearance(req.body);
    if (errors.length > 0) {
        if (wantsJson(req)) return autosaveErrors(req, res, errors);
        return renderSettings(req, res, { status: 400, forms: { appearance: { values, errors } } });
    }

    const updated = await updateAppearance(req.session.user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    if (wantsJson(req)) {
        const personal = resolveTheme({ user: req.session.user });
        return res.json({
            palette: personal.palette,
            mode: personal.mode,
            colors: personal.colors ?? null
        });
    }
    setFlash(req, 'success', 'settings.appearanceSaved');
    backToCard(req, res, 'appearance');
};

/** "I'm a wedding planner": turns a couple account into a planner account. */
const processBecomePlanner = async (req, res) => {
    if (req.session.user.isPlanner) return res.redirect('/planner');
    const updated = await upgradeToPlanner(req.session.user.id);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    setFlash(req, 'success', 'settings.becamePlanner');
    // From a handover invite, go back to it so the new planner can accept.
    const returnTo = readText(req.body?.return_to);
    res.redirect(isLocalPath(returnTo) && returnTo.startsWith('/invite/') ? returnTo : '/planner');
};

/** Planner accounts only; anyone else gets a 404, as if the page did not exist. */
const processBusiness = async (req, res, next) => {
    if (!req.session.user.isPlanner) return next();
    const { values, data, errors } = validateBusiness(req.body, {
        currentCurrency: req.session.user.invoiceCurrency
    });
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { business: { values, errors } } });

    const updated = await updateBusiness(req.session.user.id, data);
    if (!updated) return next();
    req.session.user = toSessionUser(updated);
    setFlash(req, 'success', 'settings.businessSaved');
    backToCard(req, res, 'business');
};

/** Owner only. With an email: an email invite (sent if SMTP is set up). Without: a share link. */
const processInvite = async (req, res) => {
    const { values, data, errors } = validateInvite(req.body, req.wedding);
    if (data.email && data.email === req.session.user.email.toLowerCase()) {
        errors.push({ field: 'email', key: 'settings.inviteSelf' });
    }
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { invite: { values, errors } } });

    const invite = await createInvite(req.wedding.id, req.session.user.id, data);
    const url = inviteUrlFor(req, invite.token);

    if (!invite.invited_email) {
        req.session.createdInviteUrl = url;
        setFlash(req, 'success', 'settings.shareLinkCreated');
        return res.redirect('/settings');
    }

    let sent = false;
    try {
        sent = await sendInviteEmail({
            to: invite.invited_email,
            inviteUrl: url,
            subject: req.t('email.inviteSubject', { inviter: req.session.user.name, wedding: req.wedding.name }),
            lines: [
                req.t('email.inviteIntro', { inviter: req.session.user.name, wedding: req.wedding.name }),
                req.t(invite.role === 'viewer' ? 'email.inviteViewer' : 'email.inviteEditor'),
                req.t('email.inviteExpiry')
            ],
            buttonLabel: req.t('email.inviteButton'),
            weddingId: req.wedding.id
        });
    } catch (err) {
        // The invite exists either way; the owner can copy its link from the list below.
        console.error('Invite email failed:', err.message);
    }
    if (!sent) req.session.createdInviteUrl = url;
    setFlash(req, sent ? 'success' : 'info', sent ? 'settings.inviteSent' : 'settings.inviteCreatedCopyLink', {
        email: invite.invited_email
    });
    // A link to copy shows at the top of the page; a sent invite is listed in its card.
    if (!sent) return res.redirect('/settings');
    backToCard(req, res, 'invite');
};

/**
 * Owner of a couple's own wedding: "Bring in your planner". Creates a single-use handover invite;
 * the planner who accepts it becomes the owner and the couple become clients.
 */
const processHandover = async (req, res) => {
    if (req.wedding.planner_managed) {
        setFlash(req, 'error', 'settings.handoverAlreadyPlanner');
        return backToCard(req, res, 'invite');
    }
    const { values, data, errors } = validateHandover(req.body);
    if (data.email && data.email === req.session.user.email.toLowerCase()) {
        errors.push({ field: 'email', key: 'settings.inviteSelf' });
    }
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { handover: { values, errors } } });

    const invite = await createHandoverInvite(req.wedding.id, req.session.user.id, data.email);
    const url = inviteUrlFor(req, invite.token);
    let sent = false;
    if (invite.invited_email) {
        try {
            sent = await sendInviteEmail({
                to: invite.invited_email,
                inviteUrl: url,
                subject: req.t('email.handoverSubject', { inviter: req.session.user.name, wedding: req.wedding.name }),
                lines: [
                    req.t('email.handoverIntro', { inviter: req.session.user.name, wedding: req.wedding.name }),
                    req.t('email.inviteExpiry')
                ],
                buttonLabel: req.t('email.inviteButton'),
                weddingId: req.wedding.id
            });
        } catch (err) {
            console.error('Handover email failed:', err.message);
        }
    }
    if (!sent) req.session.createdInviteUrl = url;
    setFlash(req, 'success', sent ? 'settings.handoverSent' : 'settings.handoverCreated', {
        email: invite.invited_email ?? ''
    });
    // A link to copy shows at the top of the page, so go there instead.
    if (!sent) return res.redirect('/settings');
    backToCard(req, res, 'invite');
};

const processRevokeInvite = async (req, res) => {
    const deleted = isUuid(req.params.id) && (await deleteInvite(req.params.id, req.wedding.id));
    setFlash(req, deleted ? 'success' : 'error', deleted ? 'settings.inviteRevoked' : 'settings.inviteMissing');
    backToCard(req, res, 'invite');
};

const processMemberRole = async (req, res) => {
    const role = readAssignableRole(req.body, req.wedding);
    const changed =
        role !== null && isUuid(req.params.userId) && (await updateMemberRole(req.wedding.id, req.params.userId, role));
    setFlash(req, changed ? 'success' : 'error', changed ? 'settings.roleSaved' : 'settings.memberMissing');
    backToCard(req, res, 'members');
};

const processRemoveMember = async (req, res) => {
    const removed = isUuid(req.params.userId) && (await removeMember(req.wedding.id, req.params.userId));
    setFlash(req, removed ? 'success' : 'error', removed ? 'settings.memberRemoved' : 'settings.memberMissing');
    backToCard(req, res, 'members');
};

/**
 * POST /settings/members/colleague: the owner of a planner wedding adds a colleague from their
 * company as a co-planner (CLD-018 release 2). The model checks the colleague is in the same company.
 */
const processShareWithColleague = async (req, res, next) => {
    if (!req.wedding.planner_managed) return next();
    const colleagueId = readText(req.body.colleague);
    const added =
        isUuid(colleagueId) && (await shareWeddingWithColleague(req.session.user.id, req.wedding.id, colleagueId));
    setFlash(req, added ? 'success' : 'error', added ? 'settings.colleagueAdded' : 'settings.colleagueMissing');
    backToCard(req, res, 'members');
};

/**
 * POST /settings/wedding/delete: the owner deletes the wedding for everyone, after typing its name
 * (a confirmation that works without JavaScript). A wedding with invoices is kept.
 */
const processDeleteWedding = async (req, res) => {
    const { name, id } = req.wedding;
    const { values, errors } = validateDeleteWedding(req.body, name);
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { delete: { values, errors } } });

    const outcome = await deleteWedding(id);
    if (outcome === 'hasInvoices' || outcome === 'hasTime') {
        setFlash(req, 'error', outcome === 'hasInvoices' ? 'settings.deleteHasInvoices' : 'settings.deleteHasTime', {
            name
        });
        return backToCard(req, res, 'delete');
    }
    if (req.session.activeWeddingId === id) delete req.session.activeWeddingId;
    // A second submit that waited behind the first finds it gone: say so rather than claim a second deletion.
    if (outcome === 'missing') setFlash(req, 'info', 'settings.weddingAlreadyDeleted', { name });
    else setFlash(req, 'success', 'settings.weddingDeleted', { name });
    res.redirect('/');
};

/** What each refusal of deleteAccount tells the person, and the values its message needs. */
const DELETE_ACCOUNT_REFUSALS = Object.freeze({
    subscription: () => ({ key: 'settings.deleteAccountSubscription' }),
    soleOwner: (result) => ({ key: 'settings.deleteAccountSoleOwner', vars: { names: result.weddings.join(', ') } }),
    companyAdmin: (result) => ({ key: 'settings.deleteAccountCompany', vars: { name: result.company } })
});

/**
 * POST /settings/account/delete: deletes the signed-in person's account and the weddings only they
 * belong to (models/accounts.js), after the email is typed and the password given. Then signs out.
 */
const processDeleteAccount = async (req, res) => {
    const user = req.session.user;
    const currentHash = await findPasswordHash(user.id);
    const { values, currentPassword, errors } = validateDeleteAccount(req.body, {
        email: user.email,
        hasPassword: Boolean(currentHash)
    });
    if (errors.length === 0 && currentHash && !(await verifyPassword(currentPassword, currentHash))) {
        errors.push({ field: 'current_password', key: 'settings.wrongPassword' });
    }
    if (errors.length > 0) {
        // A 401 lets the password rate limiter count wrong guesses (it skips successful requests).
        const status = errors.some((e) => e.key === 'settings.wrongPassword') ? 401 : 400;
        return renderSettings(req, res, { status, forms: { deleteAccount: { values, errors } } });
    }

    const result = await deleteAccount(user.id);
    const refusal = DELETE_ACCOUNT_REFUSALS[result.outcome];
    if (refusal) {
        const { key, vars } = refusal(result);
        return renderSettings(req, res, {
            status: 409,
            forms: { deleteAccount: { values, errors: [{ field: 'confirm_email', key, vars }] } }
        });
    }
    const { lang } = req;
    await regenerateSession(req);
    req.session.language = lang;
    setFlash(req, 'info', result.weddingsKept > 0 ? 'settings.accountDeletedKept' : 'settings.accountDeleted');
    // The sign-in page clears this device's offline copies, as after signing out.
    req.session.signedOut = true;
    res.redirect('/login');
};

/**
 * POST /settings/layout: the arrange form, or the page's drag and drop (which fills that form in
 * and gets JSON back). Saves where each section and card goes on this person's Settings page.
 */
const processSettingsLayout = async (req, res) => {
    const userId = req.session.user.id;
    const { values, data, errors } = validateSettingsLayout(req.body, {
        available: availableCards(req, res),
        current: await findSettingsLayout(userId)
    });
    if (errors.length > 0) {
        if (wantsJson(req)) return res.status(400).json({ saved: false });
        return renderSettings(req, res, { status: 400, forms: { layout: { values, errors } } });
    }
    await updateSettingsLayout(userId, data);
    if (wantsJson(req)) return res.json({ saved: true });
    setFlash(req, 'success', 'settingsLayout.saved');
    res.redirect('/settings');
};

/** POST /settings/layout/reset: the Settings page as it started. */
const processResetSettingsLayout = async (req, res) => {
    await updateSettingsLayout(req.session.user.id, {});
    setFlash(req, 'success', 'settingsLayout.wasReset');
    res.redirect('/settings');
};

/** A non-owner leaves the active wedding. Owners cannot leave (removeMember skips the owner). */
const processLeaveWedding = async (req, res) => {
    const left = await removeMember(req.wedding.id, req.session.user.id);
    if (!left) {
        setFlash(req, 'error', 'settings.ownerCannotLeave');
        return backToCard(req, res, 'leave');
    }
    delete req.session.activeWeddingId;
    setFlash(req, 'info', 'settings.leftWedding', { name: req.wedding.name });
    res.redirect('/');
};

export {
    processVendorInvite,
    processHandover,
    processBecomePlanner,
    processAppearance,
    processReminders,
    processNotifications,
    processVendorTasks,
    processBusiness,
    showSettings,
    processWeddingDetails,
    processProfile,
    processPassword,
    processEmail,
    processInvite,
    processRevokeInvite,
    processMemberRole,
    processRemoveMember,
    processShareWithColleague,
    processLeaveWedding,
    processDeleteWedding,
    processDeleteAccount,
    processSettingsLayout,
    processResetSettingsLayout
};
