import { findWeddingForMember, findWeddingsForUser } from '../models/weddings.js';
import { setFlash } from '../utils/flash.js';
import { weddingTimeZone } from '../utils/today.js';

// Clients (couples in a planner wedding) can change plans like editors; only the owner manages
// members and settings. Vendors rank below viewers: they only reach the few routes that let them
// in explicitly (see refuseVendor).
const ROLE_RANK = { vendor: 0, viewer: 1, client: 2, editor: 2, owner: 3 };

// Guards built by the factories below carry a name such as `requireDecisionRight:ask`, so the
// route-table tests (tests/integration/role-matrix.test.js) can tell which rule protects a route.
const named = (name, guard) => Object.defineProperty(guard, 'name', { value: name });

/**
 * Who asks and who answers decisions. In a planner wedding the planner side asks and the couple
 * (clients) answer; in a couple's own wedding both partners (owner and editors) may do either.
 * @param {{role: string, planner_managed: boolean}} wedding - With the current member's role.
 * @returns {{canAsk: boolean, canAnswer: boolean}}
 */
const decisionPermissions = (wedding) => {
    const rank = ROLE_RANK[wedding.role] ?? 0;
    if (wedding.planner_managed) {
        return { canAsk: rank >= ROLE_RANK.editor && wedding.role !== 'client', canAnswer: wedding.role === 'client' };
    }
    return { canAsk: rank >= ROLE_RANK.editor, canAnswer: rank >= ROLE_RANK.editor };
};

/**
 * Who sees and who changes a wedding's invoices. Only planner weddings have them: the planner
 * side (owner and editors, not the clients) manages them, the couple (clients) read them, and a
 * planner whose plan ended (demoted to viewer, `planLapsed`) still reads them. Other viewers and
 * vendors never see them. Voiding and deleting (`canRemove`) is the owner's, and the assistants'
 * (editors) too unless the planner turned that off (`assistants_void_invoices`, CLD-056).
 * @param {{role: string, planner_managed: boolean, planLapsed?: boolean, assistants_void_invoices?: boolean}} wedding
 * @returns {{canView: boolean, canManage: boolean, canRemove: boolean, canPay: boolean}} canPay: the clients may pay online (CLD-033).
 */
const invoicePermissions = (wedding) => {
    if (!wedding?.planner_managed) return { canView: false, canManage: false, canRemove: false, canPay: false };
    const canManage = (ROLE_RANK[wedding.role] ?? 0) >= ROLE_RANK.editor && wedding.role !== 'client';
    const canRemove = canManage && (wedding.role === 'owner' || wedding.assistants_void_invoices !== false);
    // Paying online (CLD-033) is for the planner's clients only.
    const canPay = wedding.role === 'client';
    return {
        canView: canManage || canPay || wedding.planLapsed === true,
        canManage,
        canRemove,
        canPay
    };
};

/**
 * Who may browse the emails the app sent about a wedding (CLD-050, owner decisions 2026-12-20):
 * its owner and its editors (the planner's team in a planner wedding, a partner in a couple's own
 * wedding). Not a planner wedding's clients, viewers or vendors.
 * @param {{role: string}|null} wedding
 * @returns {boolean}
 */
const canBrowseEmailLog = (wedding) => wedding?.role === 'owner' || wedding?.role === 'editor';

/**
 * Finds the user's active wedding: the one remembered in the session if they are still a member,
 * otherwise their first. Re-checked against wedding_members on every request, so removing
 * someone takes effect immediately.
 * @param {import('express').Request} req
 * @returns {Promise<{wedding: Object|null, weddings: Object[]}>}
 */
const findActiveWedding = async (req) => {
    const weddings = await findWeddingsForUser(req.session.user.id);
    const activeId = req.session.activeWeddingId;
    const wedding = (activeId && weddings.find((w) => w.id === activeId)) || weddings[0] || null;
    if (wedding) req.session.activeWeddingId = wedding.id;
    else delete req.session.activeWeddingId;
    return { wedding, weddings };
};

// A planner without a trial or subscription reads their client weddings but changes nothing
// there; the couple (clients) keeps full use of the wedding.
const PLANNER_SIDE_ROLES = new Set(['owner', 'editor']);

/**
 * The member's role as it applies now: a planner whose plan ended acts as a viewer in planner
 * weddings (marked `planLapsed`, so refusals can say why).
 * @param {Object|null} wedding
 * @param {{canWrite: boolean}|null} access - req.planAccess.
 * @returns {Object|null}
 */
const applyPlanAccess = (wedding, access) => {
    if (!wedding?.planner_managed || access?.canWrite !== false || !PLANNER_SIDE_ROLES.has(wedding.role))
        return wedding;
    return { ...wedding, role: 'viewer', planLapsed: true, lapsedRole: wedding.role };
};

/** Exposes the wedding (or its absence) and what the member may do in it to `req` and the views. */
const exposeWedding = (req, res, foundWedding, weddings) => {
    const wedding = applyPlanAccess(foundWedding, req.planAccess);
    const decisions = wedding ? decisionPermissions(wedding) : { canAsk: false, canAnswer: false };
    req.wedding = wedding;
    res.locals.wedding = wedding;
    res.locals.weddings = weddings;
    // A wedding's pages write their times in its own zone (CLD-082); account pages keep the app's.
    if (wedding) res.locals.timeZone = weddingTimeZone(wedding);
    res.locals.canEdit = Boolean(wedding) && ROLE_RANK[wedding.role] >= ROLE_RANK.editor;
    res.locals.isOwner = wedding?.role === 'owner';
    res.locals.isVendor = wedding?.role === 'vendor';
    res.locals.ownVendorId = wedding?.role === 'vendor' ? wedding.vendor_id : null;
    res.locals.isPlannerWedding = wedding?.planner_managed === true;
    res.locals.canAskDecisions = decisions.canAsk;
    res.locals.canAnswerDecisions = decisions.canAnswer;
    const invoices = wedding
        ? invoicePermissions(wedding)
        : { canView: false, canManage: false, canRemove: false, canPay: false };
    res.locals.canViewInvoices = invoices.canView;
    res.locals.canManageInvoices = invoices.canManage;
    res.locals.canRemoveInvoices = invoices.canRemove;
    res.locals.canPayInvoices = invoices.canPay;
};

/**
 * Loads the wedding the user is working on into `req.wedding` and the views (`wedding`,
 * `weddings`, `canEdit`, `isOwner`, `isPlannerWedding`, `canAskDecisions`, `canAnswerDecisions`).
 * Must run after requireLogin. A user with no wedding is sent to the planner dashboard (planners)
 * or to /welcome to create or join one (everyone else).
 * @type {import('express').RequestHandler}
 */
const loadActiveWedding = async (req, res, next) => {
    const { wedding, weddings } = await findActiveWedding(req);
    if (!wedding) return res.redirect(req.session.user.isPlanner ? '/planner' : '/welcome');
    exposeWedding(req, res, wedding, weddings);
    next();
};

/**
 * Like loadActiveWedding, but a user with no wedding carries on with `wedding` set to null
 * (account pages such as Settings work before a planner has any client weddings).
 * @type {import('express').RequestHandler}
 */
const loadOptionalWedding = async (req, res, next) => {
    const { wedding, weddings } = await findActiveWedding(req);
    exposeWedding(req, res, wedding, weddings);
    next();
};

/**
 * Builds middleware that only lets members with at least `minimumRole` through. Others get a
 * flash message and are sent back to the section's main page (a GET they can always open).
 * @param {'editor'|'owner'} minimumRole
 * @returns {import('express').RequestHandler}
 */
const requireWeddingRole = (minimumRole) => {
    if (!(minimumRole in ROLE_RANK) || minimumRole === 'viewer') {
        throw new Error('requireWeddingRole needs "editor" or "owner"');
    }
    const messageKey = minimumRole === 'owner' ? 'wedding.ownerOnly' : 'wedding.viewOnly';

    return named(`requireWeddingRole:${minimumRole}`, (req, res, next) => {
        if (ROLE_RANK[req.wedding?.role] >= ROLE_RANK[minimumRole]) return next();
        setFlash(req, 'error', req.wedding?.planLapsed ? 'billing.readOnlyWedding' : messageKey);
        const section = req.baseUrl || `/${req.path.split('/')[1] ?? ''}`;
        res.redirect(section || '/');
    });
};

/**
 * Switches the active wedding after confirming membership.
 * @param {import('express').Request} req
 * @param {string} weddingId - Already validated as a UUID.
 * @returns {Promise<Object|null>} The wedding, or null when the user is not a member.
 */
const switchActiveWedding = async (req, weddingId) => {
    const wedding = await findWeddingForMember(weddingId, req.session.user.id);
    if (wedding) req.session.activeWeddingId = wedding.id;
    return wedding;
};

/**
 * Builds middleware for decisions: 'ask' lets the asking side through (see decisionPermissions),
 * 'answer' the answering side. Others are sent back to /decisions with a message.
 * @param {'ask'|'answer'} action
 * @returns {import('express').RequestHandler}
 */
const requireDecisionRight = (action) => {
    if (action !== 'ask' && action !== 'answer') throw new Error('requireDecisionRight needs "ask" or "answer"');
    return named(`requireDecisionRight:${action}`, (req, res, next) => {
        const rights = decisionPermissions(req.wedding);
        if (action === 'ask' ? rights.canAsk : rights.canAnswer) return next();
        setFlash(req, 'error', action === 'ask' ? 'decisions.cannotAsk' : 'decisions.cannotAnswer');
        res.redirect('/decisions');
    });
};

/**
 * Builds middleware for invoices (see invoicePermissions). Someone who may not see them gets a 404,
 * as if the page did not exist; someone who may see but not manage them is sent back to the
 * invoice with a message (a lapsed planner is told why). 'remove' is voiding and deleting.
 * @param {'view'|'manage'|'remove'} action
 * @returns {import('express').RequestHandler}
 */
const requireInvoiceRight = (action) => {
    if (!['view', 'manage', 'remove', 'pay'].includes(action))
        throw new Error('requireInvoiceRight needs "view", "manage", "remove" or "pay"');
    return named(`requireInvoiceRight:${action}`, (req, res, next) => {
        const rights = invoicePermissions(req.wedding);
        if (!rights.canView) return next('router');
        if (action === 'pay') {
            if (rights.canPay) return next();
            setFlash(req, 'error', 'invoices.cannotPay');
            return res.redirect(`/invoices/${req.params.id}`);
        }
        if (action === 'view' || (action === 'manage' ? rights.canManage : rights.canRemove)) return next();
        const message = req.wedding.planLapsed
            ? 'billing.readOnlyWedding'
            : rights.canManage
              ? 'invoices.cannotRemove'
              : 'invoices.cannotManage';
        setFlash(req, 'error', message);
        res.redirect(req.params.id ? `/invoices/${req.params.id}` : '/invoices');
    });
};

const requireEditor = requireWeddingRole('editor');

/**
 * Lets through only those who may browse the wedding's sent emails (canBrowseEmailLog); anyone
 * else gets a 404, as if the page did not exist.
 * @type {import('express').RequestHandler}
 */
const requireEmailLogReader = named('requireEmailLogReader', (req, res, next) =>
    canBrowseEmailLog(req.wedding) ? next() : next('router')
);
const requireOwner = requireWeddingRole('owner');

/**
 * The owner guard for reading the whole wedding out (CLD-060 data export): an owner whose
 * planner plan lapsed is a viewer everywhere else, but may still take their weddings' data with
 * them (owner decision, 2026-12-20). Everyone else gets the owner-only refusal.
 * @type {import('express').RequestHandler}
 */
const requireOwnerEvenLapsed = named('requireOwnerEvenLapsed', (req, res, next) => {
    if (req.wedding?.planLapsed && req.wedding.lapsedRole === 'owner') return next();
    return requireOwner(req, res, next);
});

/**
 * Deny by default: every route that loads a wedding refuses vendors with a 404 (as if the page
 * did not exist) unless the route is one of the few written for them. Must run after
 * loadActiveWedding. Its name is checked by the tests, so keep it.
 * @type {import('express').RequestHandler}
 */
function refuseVendor(req, res, next) {
    if (req.wedding?.role === 'vendor') return next('router');
    next();
}

/**
 * For routes about one vendor (`:id`): a vendor member only reaches their own vendor; everyone
 * else carries on to the route's own checks.
 * @type {import('express').RequestHandler}
 */
const ownVendorOnly = (req, res, next) => {
    if (req.wedding?.role === 'vendor' && req.params.id !== req.wedding.vendor_id) return next('router');
    next();
};

/**
 * Lets an editor (or above) or a vendor member through; anyone else gets the editor message.
 * Vendors must still be limited to their own vendor by the route (ownVendorOnly or the controller).
 * @type {import('express').RequestHandler}
 */
const requireEditorOrVendor = (req, res, next) => {
    if (req.wedding?.role === 'vendor') return next();
    return requireEditor(req, res, next);
};

/**
 * For what only a vendor member may do, such as confirming their own times; not found for anyone
 * else. The controller still limits them to their own vendor's records.
 * @type {import('express').RequestHandler}
 */
const requireVendorMember = (req, res, next) => (req.wedding?.role === 'vendor' ? next() : next('router'));

export {
    ROLE_RANK,
    decisionPermissions,
    invoicePermissions,
    canBrowseEmailLog,
    requireInvoiceRight,
    loadActiveWedding,
    loadOptionalWedding,
    requireWeddingRole,
    requireDecisionRight,
    requireEditor,
    requireEditorOrVendor,
    requireVendorMember,
    requireEmailLogReader,
    requireOwner,
    requireOwnerEvenLapsed,
    refuseVendor,
    ownVendorOnly,
    switchActiveWedding
};
