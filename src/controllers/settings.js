import { appUrl } from '../utils/app-url.js';
import { createHandoverInvite, createInvite, deleteInvite, findInvitesForWedding } from '../models/invites.js';
import {
    findPasswordHash,
    setReminderPreferences,
    updateAppearance,
    updateSidebar,
    updateBusiness,
    updatePasswordHash,
    updateProfile,
    upgradeToPlanner
} from '../models/users.js';
import {
    CUSTOM_BACKGROUNDS,
    PALETTES,
    REMINDER_DAY_CHOICES,
    REMINDER_FREQUENCIES,
    REMINDER_KINDS,
    THEME_MODES
} from '../constants.js';
import { parseColorsKey, resolveTheme } from '../themes.js';
import {
    assignableRoles,
    deleteWedding,
    findMembers,
    removeMember,
    updateMemberRole,
    updateWedding
} from '../models/weddings.js';
import { toSessionUser } from '../middleware/auth.js';
import { isEmailConfigured, sendInviteEmail } from '../services/email.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { hashPassword, verifyPassword } from '../utils/password.js';
import { validateAppearance, validateBusiness, validatePasswordChange, validateProfile } from '../validators/auth.js';
import { isUuid, readText } from '../validators/common.js';
import { renderVendorPage, routeVendor } from './payments.js';
import { validateReminderPreferences } from '../validators/reminders.js';
import { isLocalPath } from '../utils/session.js';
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
const DEFAULT_CUSTOM_COLORS = 'a85a73-4f7a59-b8862b-n';

/** The appearance form's values from the session user, custom colours included. */
const appearanceValues = (user) => {
    const colors = parseColorsKey(user.themeColors) ?? parseColorsKey(DEFAULT_CUSTOM_COLORS);
    return { palette: user.themePalette, mode: user.themeMode, ...colors };
};

/** Whose colours this page shows: the person's own, the wedding's, or the planner's brand. */
const themeSource = (user, wedding) => {
    if (parseColorsKey(wedding?.theme_colors)) return 'wedding';
    const personal = resolveTheme({ user });
    const shown = resolveTheme({ user, wedding });
    return shown.palette === personal.palette && shown.colors === personal.colors ? 'personal' : 'brand';
};

/**
 * Renders the settings page. Every form on the page can be re-rendered with its own errors;
 * `forms` holds the values/errors for each one.
 */
const renderSettings = async (req, res, { status = 200, forms = {} } = {}) => {
    // A planner may have no wedding yet; then only the account sections are shown.
    const wedding = req.wedding;
    const isOwner = wedding?.role === 'owner';
    const [members, invites, passwordHash] = await Promise.all([
        wedding && wedding.role !== 'vendor' ? findMembers(wedding.id) : [],
        isOwner ? findInvitesForWedding(wedding.id) : [],
        findPasswordHash(req.session.user.id)
    ]);

    res.status(status).render('settings', {
        // Nothing to arrange for a vendor in this wedding (their menu is fixed).
        canArrangeMenu: navItemsFor(navContext(res.locals)).length > 0,
        title: req.t('settings.title'),
        members,
        invites: invites.map((invite) => ({ ...invite, url: inviteUrlFor(req, invite.token) })),
        hasPassword: Boolean(passwordHash),
        emailEnabled: isEmailConfigured(),
        weddingForm: forms.wedding ?? {
            values: { name: wedding?.name ?? '', wedding_date: toIsoDate(wedding?.wedding_date) },
            errors: []
        },
        profileForm: forms.profile ?? {
            values: { display_name: req.session.user.name, language: req.session.user.language },
            errors: []
        },
        passwordForm: forms.password ?? { errors: [] },
        remindersForm: forms.reminders ?? {
            values: {
                on: req.session.user.reminderEmails,
                days: String(req.session.user.reminderDays),
                frequency: req.session.user.reminderFrequency,
                kinds: req.session.user.reminderKinds
            },
            errors: []
        },
        reminderDayChoices: REMINDER_DAY_CHOICES,
        reminderFrequencies: REMINDER_FREQUENCIES,
        reminderKinds: REMINDER_KINDS,
        palettes: PALETTES,
        themeModes: THEME_MODES,
        customBackgrounds: CUSTOM_BACKGROUNDS,
        appearanceForm: forms.appearance ?? { values: appearanceValues(req.session.user), errors: [] },
        themeSource: themeSource(req.session.user, wedding),
        businessForm: forms.business ?? {
            values: {
                business_name: req.session.user.businessName ?? '',
                brand_palette: req.session.user.brandPalette ?? ''
            },
            errors: []
        },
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
    res.redirect('/settings');
};

const processProfile = async (req, res) => {
    const { values, data, errors } = validateProfile(req.body);
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { profile: { values, errors } } });

    const updated = await updateProfile(req.session.user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    req.session.language = updated.language;
    setFlash(req, 'success', 'settings.profileSaved');
    res.redirect('/settings');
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
    res.redirect('/settings');
};

/** Reminder email choices (see services/reminders.js). An unticked checkbox sends nothing. */
const processReminders = async (req, res) => {
    const user = req.session.user;
    const { values, data, errors } = validateReminderPreferences(req.body, {
        days: user.reminderDays,
        frequency: user.reminderFrequency,
        kinds: user.reminderKinds
    });
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { reminders: { values, errors } } });
    const updated = await setReminderPreferences(user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    setFlash(req, 'success', updated.reminder_emails ? 'settings.remindersOn' : 'settings.remindersOff');
    res.redirect('/settings');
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
            buttonLabel: req.t('email.inviteButton')
        });
    } catch (err) {
        console.error('Invite email failed:', err.message);
    }
    if (!sent) req.session.createdInviteUrl = url;
    setFlash(req, sent ? 'success' : 'info', sent ? 'settings.inviteSent' : 'settings.inviteCreatedCopyLink', {
        email: invite.invited_email
    });
    res.redirect('/settings');
};

/**
 * Saves the appearance form. The settings page saves itself with fetch as you change it; those
 * requests ask for JSON and get the theme back, plus whether it is what this page shows (inside a
 * wedding with its own colours or a planner's brand, the personal choice applies elsewhere).
 */
const processAppearance = async (req, res) => {
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    const { values, data, errors } = validateAppearance(req.body);
    if (errors.length > 0) {
        if (wantsJson) return res.status(400).json({ errors: errors.map((error) => req.t(error.key, error.vars)) });
        return renderSettings(req, res, { status: 400, forms: { appearance: { values, errors } } });
    }

    const updated = await updateAppearance(req.session.user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    if (wantsJson) {
        const personal = resolveTheme({ user: req.session.user });
        const shown = resolveTheme({ user: req.session.user, wedding: req.wedding });
        return res.json({
            palette: personal.palette,
            mode: personal.mode,
            colors: personal.colors ?? null,
            applied: shown.palette === personal.palette && shown.colors === personal.colors
        });
    }
    setFlash(req, 'success', 'settings.appearanceSaved');
    res.redirect('/settings');
};

/**
 * POST /settings/sidebar: hides or shows the side header and returns to the page it was used on.
 * The page's script sends it in the background and gets JSON back.
 */
const processSidebar = async (req, res) => {
    const collapsed = readText(req.body?.collapsed) === '1';
    const updated = await updateSidebar(req.session.user.id, collapsed);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    if (req.accepts(['html', 'json']) === 'json') return res.json({ collapsed });
    const returnTo = readText(req.body?.return_to);
    res.redirect(isLocalPath(returnTo) ? returnTo : '/');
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
    const { values, data, errors } = validateBusiness(req.body);
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { business: { values, errors } } });

    const updated = await updateBusiness(req.session.user.id, data);
    if (!updated) return next();
    req.session.user = toSessionUser(updated);
    setFlash(req, 'success', 'settings.businessSaved');
    res.redirect('/settings');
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
            buttonLabel: req.t('email.inviteButton')
        });
    } catch (err) {
        // The invite exists either way; the owner can copy its link from the list below.
        console.error('Invite email failed:', err.message);
    }
    if (!sent) req.session.createdInviteUrl = url;
    setFlash(req, sent ? 'success' : 'info', sent ? 'settings.inviteSent' : 'settings.inviteCreatedCopyLink', {
        email: invite.invited_email
    });
    res.redirect('/settings');
};

/**
 * Owner of a couple's own wedding: "Bring in your planner". Creates a single-use handover invite;
 * the planner who accepts it becomes the owner and the couple become clients.
 */
const processHandover = async (req, res) => {
    if (req.wedding.planner_managed) {
        setFlash(req, 'error', 'settings.handoverAlreadyPlanner');
        return res.redirect('/settings');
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
                buttonLabel: req.t('email.inviteButton')
            });
        } catch (err) {
            console.error('Handover email failed:', err.message);
        }
    }
    if (!sent) req.session.createdInviteUrl = url;
    setFlash(req, 'success', sent ? 'settings.handoverSent' : 'settings.handoverCreated', {
        email: invite.invited_email ?? ''
    });
    res.redirect('/settings');
};

const processRevokeInvite = async (req, res) => {
    const deleted = isUuid(req.params.id) && (await deleteInvite(req.params.id, req.wedding.id));
    setFlash(req, deleted ? 'success' : 'error', deleted ? 'settings.inviteRevoked' : 'settings.inviteMissing');
    res.redirect('/settings');
};

const processMemberRole = async (req, res) => {
    const role = readAssignableRole(req.body, req.wedding);
    const changed =
        role !== null && isUuid(req.params.userId) && (await updateMemberRole(req.wedding.id, req.params.userId, role));
    setFlash(req, changed ? 'success' : 'error', changed ? 'settings.roleSaved' : 'settings.memberMissing');
    res.redirect('/settings');
};

const processRemoveMember = async (req, res) => {
    const removed = isUuid(req.params.userId) && (await removeMember(req.wedding.id, req.params.userId));
    setFlash(req, removed ? 'success' : 'error', removed ? 'settings.memberRemoved' : 'settings.memberMissing');
    res.redirect('/settings');
};

/** A non-owner leaves the active wedding. Owners cannot leave (removeMember skips the owner). */
/**
 * POST /settings/wedding/delete: the owner deletes the wedding for everyone, after typing its name
 * (a confirmation that works without JavaScript). A wedding with invoices is kept.
 */
const processDeleteWedding = async (req, res) => {
    const { name, id } = req.wedding;
    const { values, errors } = validateDeleteWedding(req.body, name);
    if (errors.length > 0) return renderSettings(req, res, { status: 400, forms: { delete: { values, errors } } });

    const outcome = await deleteWedding(id);
    if (outcome === 'hasInvoices') {
        setFlash(req, 'error', 'settings.deleteHasInvoices', { name });
        return res.redirect('/settings');
    }
    if (req.session.activeWeddingId === id) delete req.session.activeWeddingId;
    setFlash(req, 'success', 'settings.weddingDeleted', { name });
    res.redirect('/');
};

const processLeaveWedding = async (req, res) => {
    const left = await removeMember(req.wedding.id, req.session.user.id);
    if (!left) {
        setFlash(req, 'error', 'settings.ownerCannotLeave');
        return res.redirect('/settings');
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
    processSidebar,
    processReminders,
    processBusiness,
    showSettings,
    processWeddingDetails,
    processProfile,
    processPassword,
    processInvite,
    processRevokeInvite,
    processMemberRole,
    processRemoveMember,
    processLeaveWedding,
    processDeleteWedding
};
