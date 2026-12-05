import { LEGAL_SECTIONS, legalDetails } from '../utils/legal.js';

/** Builds the handler for one public legal page (terms or privacy). */
const legalPage = (page) => (req, res) => {
    res.render('legal', {
        title: req.t(`legal.${page}.title`),
        description: req.t(`meta.${page}`),
        page,
        sections: LEGAL_SECTIONS[page],
        legal: legalDetails()
    });
};

/** GET /terms: the terms of service (public). */
const showTerms = legalPage('terms');

/** GET /privacy: the privacy policy (public). */
const showPrivacy = legalPage('privacy');

export { showTerms, showPrivacy };
