import { LEGAL_SECTIONS, legalDetails } from '../utils/legal.js';

/** Builds the handler for one public legal page (terms or privacy). */
const legalPage = (page) => (req, res) => {
    const legal = legalDetails();
    res.render('legal', {
        title: req.t(`legal.${page}.title`),
        description: req.t(`meta.${page}`),
        // A draft names "[Business name]": not something to show in search results.
        noindex: legal.isDraft,
        page,
        sections: LEGAL_SECTIONS[page],
        legal
    });
};

/** GET /terms: the terms of service (public). */
const showTerms = legalPage('terms');

/** GET /privacy: the privacy policy (public). */
const showPrivacy = legalPage('privacy');

export { showTerms, showPrivacy };
