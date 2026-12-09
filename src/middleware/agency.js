import { AGENCY_ROLE_RANK } from '../constants.js';
import { setFlash } from '../utils/flash.js';

/**
 * Lets through only the administrator of a planning company. The company comes from the person's
 * own membership (loaded with the session user on every request), never from the request; the
 * models scope every change to the company the person administers as well.
 * @type {import('express').RequestHandler}
 */
const requireAgencyAdmin = (req, res, next) => {
    const role = req.session.user?.agency?.role;
    if ((AGENCY_ROLE_RANK[role] ?? 0) >= AGENCY_ROLE_RANK.admin) return next();
    setFlash(req, 'error', 'agency.adminOnly');
    res.redirect('/agency');
};

export { requireAgencyAdmin };
