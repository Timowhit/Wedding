import { PG_ERRORS } from '../models/db.js';
import { findPublicSchedule, findPublishedWebsite, findWebsite, saveWebsite } from '../models/websites.js';
import { resolveTheme } from '../themes.js';
import { appUrl } from '../utils/app-url.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { isSlug, suggestSlug, validateWebsite } from '../validators/websites.js';

/** A website's settings as form values (a new one starts unpublished, with the schedule shown). */
const formValues = (site, wedding) => ({
    slug: site?.slug ?? suggestSlug(wedding.name),
    headline: site?.headline ?? '',
    welcome: site?.welcome ?? '',
    venue_name: site?.venue_name ?? '',
    venue_address: site?.venue_address ?? '',
    travel: site?.travel ?? '',
    stay: site?.stay ?? '',
    published: site?.published ?? false,
    show_schedule: site?.show_schedule ?? true
});

const renderWebsiteSettings = async (req, res, { status = 200, values, errors = [] } = {}) => {
    const site = await findWebsite(req.wedding.id);
    res.status(status).render('website', {
        title: req.t('website.title'),
        site,
        siteBase: `${appUrl(req)}/w/`,
        values: values ?? formValues(site, req.wedding),
        errors
    });
};

/** GET /website (member): the site's address and, for editors, its settings. */
const showWebsite = (req, res) => renderWebsiteSettings(req, res);

/** POST /website (editor): saves the settings; the address must be free. */
const processWebsite = async (req, res) => {
    const { values, data, errors } = validateWebsite(req.body);
    if (errors.length > 0) return renderWebsiteSettings(req, res, { status: 400, values, errors });
    try {
        await saveWebsite(req.wedding.id, data);
    } catch (error) {
        if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
        const taken = [{ field: 'slug', key: 'website.slugTaken' }];
        return renderWebsiteSettings(req, res, { status: 400, values, errors: taken });
    }
    setFlash(req, 'success', data.published ? 'website.savedPublished' : 'website.savedHidden');
    res.redirect('/website');
};

/** GET /w/:slug (public): the published website, in the wedding's colours. */
const showPublicSite = async (req, res, next) => {
    const site = isSlug(req.params.slug) ? await findPublishedWebsite(req.params.slug) : null;
    if (!site) return next();
    const schedule = site.show_schedule ? await findPublicSchedule(site.wedding_id) : [];
    // Shared on purpose, but kept out of search engines: guests get the address from the couple.
    res.set('X-Robots-Tag', 'noindex, nofollow');
    // The page wears the wedding's colours, whoever is looking (the visitor's own theme doesn't apply).
    res.locals.currentTheme = () => resolveTheme({ wedding: site });
    res.render('site', {
        title: site.headline || site.wedding_name,
        site,
        weddingDate: site.wedding_date ? toIsoDate(site.wedding_date) : null,
        schedule
    });
};

export { showWebsite, processWebsite, showPublicSite };
