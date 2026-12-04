import { isStripeConfigured } from '../services/stripe.js';
import { foundingDiscountPct, hasFeature, planAccess } from '../utils/billing.js';
import { setFlash } from '../utils/flash.js';

const READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * Works out what the signed-in person may do with planner features (utils/billing.js) and
 * exposes it as `req.planAccess` and `planAccess` in views. Recomputed on every request from
 * the freshly loaded user, so a trial that ends or a webhook that lands applies at once.
 * @type {import('express').RequestHandler}
 */
const exposePlanAccess = (req, res, next) => {
    const access = req.session.user ? planAccess(req.session.user, { configured: isStripeConfigured() }) : null;
    req.planAccess = access;
    res.locals.planAccess = access;
    res.locals.foundingPct = foundingDiscountPct(req.session.user?.foundingNumber);
    next();
};

/**
 * Planner pages stay readable without a plan, but changes need a trial or a subscription: any
 * other request goes to /billing with a note. Must run after requirePlanner.
 * @type {import('express').RequestHandler}
 */
const requirePlannerWrite = (req, res, next) => {
    if (READ_METHODS.has(req.method) || req.planAccess?.canWrite) return next();
    setFlash(req, 'error', 'billing.readOnly');
    res.redirect('/billing');
};

/**
 * Builds middleware for a feature that needs more than Solo (PLAN_FEATURES). Without it the
 * planner is sent to /billing to upgrade; a planner whose plan ended may still read what they have.
 * @param {string} feature
 * @returns {import('express').RequestHandler}
 */
const requireFeature = (feature) => (req, res, next) => {
    const access = req.planAccess;
    if (access && (hasFeature(access, feature) || (!access.canWrite && READ_METHODS.has(req.method)))) return next();
    setFlash(req, 'info', 'billing.needsProfessional');
    res.redirect('/billing');
};

export { exposePlanAccess, requirePlannerWrite, requireFeature };
