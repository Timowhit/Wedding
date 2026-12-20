import { PG_ERRORS } from '../models/db.js';
import { randomBytes } from 'node:crypto';
import { findWeddingForMember } from '../models/weddings.js';
import { findPublicSchedule, findWebsite, findWebsiteBySlug, saveWebsite } from '../models/websites.js';
import { siteTheme } from '../themes.js';
import { appUrl } from '../utils/app-url.js';
import { setFlash } from '../utils/flash.js';
import { toIsoDate } from '../utils/format.js';
import { isSlug, suggestSlug, validateWebsite } from '../validators/websites.js';

// A suggested address gets a random ending, so nobody finds a page (with its date and venue) by guessing.
const SUFFIX_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const SUFFIX_LENGTH = 4;
const randomSuffix = () =>
    Array.from(randomBytes(SUFFIX_LENGTH), (byte) => SUFFIX_ALPHABET[byte % SUFFIX_ALPHABET.length]).join('');
const suggestedSlug = (name) => [suggestSlug(name), randomSuffix()].filter(Boolean).join('-');

/** A website's settings as form values (a new one starts unpublished, with the schedule shown). */
const formValues = (site, wedding) => ({
    slug: site?.slug ?? suggestedSlug(wedding.name),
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

/**
 * GET /w/:slug (public): the published website, in the wedding's colours. Members of the wedding
 * also see it before it is published, with a notice. An archived wedding's site is gone.
 */
const showPublicSite = async (req, res, next) => {
    const { slug } = req.params;
    if (!isSlug(slug)) return next();
    if (slug !== slug.toLowerCase()) return res.redirect(301, `/w/${slug.toLowerCase()}`);
    const site = await findWebsiteBySlug(slug);
    if (!site || site.archived_at) return next();
    const preview =
        !site.published &&
        Boolean(req.session?.user && (await findWeddingForMember(site.wedding_id, req.session.user.id)));
    if (!site.published && !preview) return next();
    const schedule = site.show_schedule ? await findPublicSchedule(site.wedding_id) : [];
    // Shared on purpose, but kept out of search engines (guests get the address from the couple),
    // and never served from cache, so unpublishing takes effect at once. A signed-in viewer's copy
    // (perhaps an unpublished preview) is not stored at all, so Back after sign-out can't show it.
    res.set({
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': req.session?.user ? 'private, no-store' : 'private, no-cache'
    });
    res.locals.publicPage = true;
    // The page wears the wedding's colours, whoever is looking (the visitor's own theme doesn't apply).
    res.locals.currentTheme = () => siteTheme(site);
    res.render('site', {
        title: site.headline || site.wedding_name,
        invitationPreview: true,
        site,
        weddingDate: site.wedding_date ? toIsoDate(site.wedding_date) : null,
        preview,
        schedule
    });
};

export { showWebsite, processWebsite, showPublicSite };
