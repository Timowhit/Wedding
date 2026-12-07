import db from './db.js';

const SITE_COLUMNS = `slug, published, headline, welcome, venue_name, venue_address, travel, stay, show_schedule`;

/**
 * The wedding's website settings, or null when it has none yet.
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findWebsite = async (weddingId) => {
    const result = await db.query(`SELECT ${SITE_COLUMNS} FROM wedding_sites WHERE wedding_id = $1;`, [weddingId]);
    return result.rows[0] ?? null;
};

/**
 * A website by its address, with what the public page shows of its wedding (name, date, colours)
 * and whether it is published or its wedding archived; the caller decides who may see it.
 * @param {string} slug - Already checked for shape.
 * @returns {Promise<Object|null>}
 */
const findWebsiteBySlug = async (slug) => {
    const result = await db.query(
        `SELECT ${SITE_COLUMNS.split(', ')
            .map((column) => `s.${column}`)
            .join(', ')},
                w.id AS wedding_id, w.name AS wedding_name, w.wedding_date, w.theme_colors, w.planner_managed, w.archived_at,
                (SELECT ou.brand_palette FROM wedding_members om JOIN users ou ON ou.id = om.user_id
                 WHERE om.wedding_id = w.id AND om.role = 'owner' AND ou.account_type = 'planner') AS owner_brand_palette
         FROM wedding_sites s JOIN weddings w ON w.id = s.wedding_id
         WHERE s.slug = $1;`,
        [slug]
    );
    return result.rows[0] ?? null;
};

/**
 * Creates or replaces the wedding's website settings.
 * @param {string} weddingId
 * @param {{slug: string, published: boolean, headline: string|null, welcome: string|null, venueName: string|null, venueAddress: string|null, travel: string|null, stay: string|null, showSchedule: boolean}} site
 *        Already validated.
 * @returns {Promise<void>}
 * @throws {Error} PG_ERRORS.UNIQUE_VIOLATION when another wedding already uses the slug.
 */
const saveWebsite = async (weddingId, site) => {
    await db.query(
        `INSERT INTO wedding_sites (wedding_id, slug, published, headline, welcome, venue_name, venue_address, travel, stay, show_schedule)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (wedding_id) DO UPDATE SET
           slug = EXCLUDED.slug, published = EXCLUDED.published, headline = EXCLUDED.headline,
           welcome = EXCLUDED.welcome, venue_name = EXCLUDED.venue_name, venue_address = EXCLUDED.venue_address,
           travel = EXCLUDED.travel, stay = EXCLUDED.stay, show_schedule = EXCLUDED.show_schedule, updated_at = NOW();`,
        [
            weddingId,
            site.slug,
            site.published,
            site.headline,
            site.welcome,
            site.venueName,
            site.venueAddress,
            site.travel,
            site.stay,
            site.showSchedule
        ]
    );
};

/**
 * The public schedule: times, titles and places only (never contacts, notes or vendors).
 * @param {string} weddingId
 * @returns {Promise<Array<{starts_at: string, ends_at: string|null, title: string, location: string|null}>>}
 */
const findPublicSchedule = async (weddingId) => {
    const result = await db.query(
        `SELECT to_char(starts_at, 'HH24:MI') AS starts_at, to_char(ends_at, 'HH24:MI') AS ends_at, title, location
         FROM schedule_items WHERE wedding_id = $1 AND phase = 'event' ORDER BY starts_at, created_at, id;`,
        [weddingId]
    );
    return result.rows;
};

export { findWebsite, findWebsiteBySlug, saveWebsite, findPublicSchedule };
