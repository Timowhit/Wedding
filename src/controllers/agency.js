import { AGENCY_NAME_MAX, AGENCY_SEATS, WRITABLE_SUBSCRIPTION_STATUSES } from '../constants.js';
import {
    acceptAgencyInvite,
    createAgency,
    createAgencyInvite,
    findAgencyForUser,
    findAgencyInviteByToken,
    findAgencyInvites,
    findAgencyMembers,
    leaveAgency,
    removeAgencyMember,
    renameAgency,
    revokeAgencyInvite
} from '../models/agencies.js';
import { sendInviteEmail } from '../services/email.js';
import { appUrl } from '../utils/app-url.js';
import { agencyCovers, hasFeature } from '../utils/billing.js';
import { setFlash } from '../utils/flash.js';
import { isAgencyToken, validateAgencyInvite, validateAgencyName } from '../validators/agencies.js';
import { isUuid } from '../validators/common.js';

const joinUrlFor = (req, token) => new URL(`/agency/join/${token}`, appUrl(req)).href;

/** The link of an invite created on the previous request whose email did not go out, shown once. */
const takeCreatedInviteUrl = (req) => {
    const url = req.session.createdAgencyInviteUrl ?? null;
    delete req.session.createdAgencyInviteUrl;
    return url;
};

/**
 * The company page: start a company, or see its members; the administrator also invites and
 * removes planners. Every figure comes from the signed-in person's own membership.
 */
const renderAgency = async (req, res, { status = 200, nameForm, inviteForm } = {}) => {
    const user = req.session.user;
    const agency = await findAgencyForUser(user.id);
    const isAdmin = agency?.role === 'admin';
    const [members, invites] = await Promise.all([
        agency ? findAgencyMembers(user.id) : [],
        isAdmin ? findAgencyInvites(user.id) : []
    ]);
    res.status(status).render('agency', {
        title: req.t('agency.title'),
        agency,
        isAdmin,
        members,
        invites: invites.map((invite) => ({ ...invite, url: joinUrlFor(req, invite.token) })),
        seats: AGENCY_SEATS,
        seatsFull: members.length >= AGENCY_SEATS,
        canStart: Boolean(req.planAccess?.canWrite) && hasFeature(req.planAccess, 'team'),
        // Without billing nobody is limited, so there is nothing for the company to cover.
        covered: req.planAccess?.status === 'free' || agencyCovers(user.agency),
        // A planner covered by their company who still pays for a plan of their own.
        paysOwnPlan: !isAdmin && WRITABLE_SUBSCRIPTION_STATUSES.includes(user.subscriptionStatus),
        createdInviteUrl: takeCreatedInviteUrl(req),
        nameMax: AGENCY_NAME_MAX,
        nameForm: nameForm ?? { values: { name: agency?.name ?? '' }, errors: [] },
        inviteForm: inviteForm ?? { values: { email: '' }, errors: [] }
    });
};

/** GET /agency */
const showAgency = (req, res) => renderAgency(req, res);

/** POST /agency: start a company, with the signed-in planner as its administrator. */
const processCreateAgency = async (req, res) => {
    const { values, data, errors } = validateAgencyName(req.body);
    if (errors.length > 0) return renderAgency(req, res, { status: 400, nameForm: { values, errors } });
    const agency = await createAgency(req.session.user.id, data.name);
    if (!agency) {
        setFlash(req, 'error', 'agency.alreadyIn');
        return res.redirect('/agency');
    }
    setFlash(req, 'success', 'agency.created', { name: agency.name });
    res.redirect('/agency');
};

/** POST /agency/name: the administrator renames the company. */
const processRenameAgency = async (req, res) => {
    const { values, data, errors } = validateAgencyName(req.body);
    if (errors.length > 0) return renderAgency(req, res, { status: 400, nameForm: { values, errors } });
    await renameAgency(req.session.user.id, data.name);
    setFlash(req, 'success', 'agency.renamed', { name: data.name });
    res.redirect('/agency');
};

/** POST /agency/invites: the administrator invites a planner by email. */
const processAgencyInvite = async (req, res) => {
    const { values, data, errors } = validateAgencyInvite(req.body);
    if (data.email && data.email === req.session.user.email.toLowerCase()) {
        errors.push({ field: 'email', key: 'settings.inviteSelf' });
    }
    if (errors.length > 0) return renderAgency(req, res, { status: 400, inviteForm: { values, errors } });

    const result = await createAgencyInvite(req.session.user.id, data.email);
    if (result.outcome !== 'created') {
        const key = { member: 'agency.alreadyMember', full: 'agency.full', none: 'agency.adminOnly' }[result.outcome];
        return renderAgency(req, res, {
            status: 400,
            inviteForm: { values, errors: [{ field: 'email', key, vars: { seats: AGENCY_SEATS } }] }
        });
    }

    const url = joinUrlFor(req, result.invite.token);
    const company = req.session.user.agency?.name ?? '';
    let sent = false;
    try {
        sent = await sendInviteEmail({
            to: result.invite.invited_email,
            inviteUrl: url,
            subject: req.t('email.agencyInviteSubject', { inviter: req.session.user.name, company }),
            lines: [
                req.t('email.agencyInviteIntro', { inviter: req.session.user.name, company }),
                req.t('agency.privacyNotice'),
                req.t('email.inviteExpiry')
            ],
            buttonLabel: req.t('email.inviteButton')
        });
    } catch (err) {
        // The invite exists either way; the administrator can copy its link from the list.
        console.error('Company invite email failed:', err.message);
    }
    if (!sent) req.session.createdAgencyInviteUrl = url;
    setFlash(req, sent ? 'success' : 'info', sent ? 'settings.inviteSent' : 'settings.inviteCreatedCopyLink', {
        email: result.invite.invited_email
    });
    res.redirect('/agency');
};

/** POST /agency/invites/:id/delete: the administrator withdraws a pending invite. */
const processRevokeAgencyInvite = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const revoked = await revokeAgencyInvite(req.session.user.id, req.params.id);
    if (!revoked) return next();
    setFlash(req, 'success', 'settings.inviteRevoked');
    res.redirect('/agency');
};

/** POST /agency/members/:userId/delete: the administrator removes a planner from the company. */
const processRemoveAgencyMember = async (req, res, next) => {
    if (!isUuid(req.params.userId)) return next();
    const removed = await removeAgencyMember(req.session.user.id, req.params.userId);
    if (!removed) return next();
    setFlash(req, 'success', 'agency.removed');
    res.redirect('/agency');
};

/** POST /agency/leave: a planner leaves their company. Their weddings and records stay theirs. */
const processLeaveAgency = async (req, res) => {
    const left = await leaveAgency(req.session.user.id);
    setFlash(req, left ? 'success' : 'error', left ? 'agency.left' : 'agency.cannotLeave');
    res.redirect('/agency');
};

/** Loads the invite for :token, or null for a malformed or unknown token (-> 404). */
const loadInvite = async (req) => (isAgencyToken(req.params.token) ? findAgencyInviteByToken(req.params.token) : null);

const isForSomeoneElse = (invite, user) => invite.invited_email.toLowerCase() !== user.email.toLowerCase();

/** GET /agency/join/:token: what joining means (the privacy notice), then Join. */
const showAgencyJoin = async (req, res, next) => {
    const invite = await loadInvite(req);
    if (!invite) return next();
    const user = req.session.user;
    // The link is a key: never something for search results.
    res.set('X-Robots-Tag', 'noindex, nofollow');
    res.render('agency-join', {
        title: req.t('agency.joinTitle'),
        invite,
        wrongAccount: isForSomeoneElse(invite, user),
        inAgency: Boolean(user.agency)
    });
};

/** POST /agency/join/:token/accept */
const processAcceptAgencyJoin = async (req, res, next) => {
    const invite = await loadInvite(req);
    if (!invite) return next();
    const back = `/agency/join/${invite.token}`;
    const user = req.session.user;
    if (isForSomeoneElse(invite, user)) {
        setFlash(req, 'error', 'invite.wrongAccount', { email: invite.invited_email });
        return res.redirect(back);
    }
    if (!user.isPlanner) {
        setFlash(req, 'error', 'agency.needsPlanner');
        return res.redirect(back);
    }
    const outcome = await acceptAgencyInvite(invite.token, user);
    if (outcome !== 'joined') {
        const key = { unavailable: 'invite.unavailable', full: 'agency.full', inAgency: 'agency.alreadyIn' }[outcome];
        setFlash(req, 'error', key, { seats: AGENCY_SEATS });
        return res.redirect(back);
    }
    setFlash(req, 'success', 'agency.joined', { name: invite.agency_name });
    res.redirect('/agency');
};

export {
    showAgency,
    processCreateAgency,
    processRenameAgency,
    processAgencyInvite,
    processRevokeAgencyInvite,
    processRemoveAgencyMember,
    processLeaveAgency,
    showAgencyJoin,
    processAcceptAgencyJoin
};
