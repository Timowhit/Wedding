import db, { withTransaction } from './db.js';

const GUEST_COLUMNS =
    'id, name, rsvp, diet, plus_one, group_name, table_id, meal, accessibility, custom, created_at, rsvp_token, rsvp_answered_at';

/**
 * Guests alphabetically, optionally only one RSVP status.
 * @param {string} weddingId
 * @param {string|null} [rsvp] - Already validated against RSVP_STATUSES.
 * @returns {Promise<Array<Object>>}
 */
const findGuests = async (weddingId, rsvp = null) => {
    const result = await db.query(
        `SELECT ${GUEST_COLUMNS}
         FROM guests
         WHERE wedding_id = $1 AND ($2::text IS NULL OR rsvp = $2)
         ORDER BY LOWER(name) ASC, id ASC;`,
        [weddingId, rsvp]
    );
    return result.rows;
};

/**
 * RSVP counts over all guests. coming: everyone who has not declined, plus their plus-ones.
 * @param {string} weddingId
 * @returns {Promise<{total: number, confirmed: number, pending: number, declined: number, plusOnes: number, coming: number}>}
 */
const findGuestStats = async (weddingId) => {
    const result = await db.query(
        `SELECT COUNT(*) AS total,
                COUNT(*) FILTER (WHERE rsvp = 'Confirmed') AS confirmed,
                COUNT(*) FILTER (WHERE rsvp = 'Pending') AS pending,
                COUNT(*) FILTER (WHERE rsvp = 'Declined') AS declined,
                COUNT(*) FILTER (WHERE plus_one IS NOT NULL AND plus_one <> '') AS plus_ones,
                COUNT(*) FILTER (WHERE rsvp <> 'Declined')
                    + COUNT(*) FILTER (WHERE rsvp <> 'Declined' AND plus_one IS NOT NULL AND plus_one <> '') AS coming
         FROM guests WHERE wedding_id = $1;`,
        [weddingId]
    );
    const row = result.rows[0];
    return {
        total: Number(row.total),
        confirmed: Number(row.confirmed),
        pending: Number(row.pending),
        declined: Number(row.declined),
        plusOnes: Number(row.plus_ones),
        coming: Number(row.coming)
    };
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<Object|null>}
 */
const findGuest = async (id, weddingId) => {
    const result = await db.query(`SELECT ${GUEST_COLUMNS} FROM guests WHERE id = $1 AND wedding_id = $2;`, [
        id,
        weddingId
    ]);
    return result.rows[0] ?? null;
};

/**
 * How many guests who haven't declined chose each meal (most chosen first), and how many haven't
 * chosen yet. Meals are free text, so "fish" and "Fish" count together, shown as first written.
 * @param {string} weddingId
 * @returns {Promise<{meals: Array<{meal: string, count: number}>, notChosen: number}>}
 */
const findMealSummary = async (weddingId) => {
    const result = await db.query(
        `SELECT MIN(meal) AS meal, COUNT(*)::int AS count, meal IS NULL AS not_chosen
         FROM guests
         WHERE wedding_id = $1 AND rsvp <> 'Declined'
         GROUP BY LOWER(meal), meal IS NULL
         ORDER BY not_chosen, count DESC, LOWER(MIN(meal));`,
        [weddingId]
    );
    const notChosen = result.rows.find((row) => row.not_chosen)?.count ?? 0;
    return {
        meals: result.rows.filter((row) => !row.not_chosen).map(({ meal, count }) => ({ meal, count })),
        notChosen
    };
};

/**
 * Every meal written for this wedding, for the form's suggestions.
 * @param {string} weddingId
 * @returns {Promise<string[]>}
 */
const findMealOptions = async (weddingId) => {
    const result = await db.query(
        `SELECT MIN(meal) AS meal FROM guests WHERE wedding_id = $1 AND meal IS NOT NULL GROUP BY LOWER(meal) ORDER BY LOWER(MIN(meal));`,
        [weddingId]
    );
    return result.rows.map((row) => row.meal);
};

/**
 * @param {string} weddingId
 * @param {{name: string, rsvp: string, diet: string|null, plusOne: string|null, groupName: string|null, meal?: string|null, accessibility?: string|null}} values - Already validated.
 * @returns {Promise<{id: string, name: string}>}
 */
const createGuest = async (
    weddingId,
    { name, rsvp, diet, plusOne, groupName = null, meal = null, accessibility = null }
) => {
    const result = await db.query(
        `INSERT INTO guests (wedding_id, name, rsvp, diet, plus_one, group_name, meal, accessibility)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id, name;`,
        [weddingId, name, rsvp, diet, plusOne, groupName, meal, accessibility]
    );
    return result.rows[0];
};

/**
 * Adds imported guests whose names are not on the list yet, compared as nameKey() in
 * validators/guest-import.js does: composed accents, single spaces, any case.
 * The check and the inserts run under one lock per wedding, so two imports at once can't add the
 * same person twice.
 * @param {string} weddingId
 * @param {Array<Object>} guests - Already validated, as for createGuest.
 * @returns {Promise<number>} How many were added.
 */
const addGuestsIfMissing = (weddingId, guests) =>
    withTransaction(async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('guests:' || $1));`, [weddingId]);
        let added = 0;
        for (const { name, rsvp, diet, plusOne, groupName, meal, accessibility } of guests) {
            const result = await client.query(
                `INSERT INTO guests (wedding_id, name, rsvp, diet, plus_one, group_name, meal, accessibility)
                 SELECT $1, $2, $3, $4, $5, $6, $7, $8
                 WHERE NOT EXISTS (
                   SELECT 1 FROM guests WHERE wedding_id = $1
                     AND LOWER(BTRIM(regexp_replace(normalize(name, NFC), '\\s+', ' ', 'g')))
                       = LOWER(BTRIM(regexp_replace(normalize($2, NFC), '\\s+', ' ', 'g'))));`,
                [weddingId, name, rsvp, diet, plusOne, groupName, meal, accessibility]
            );
            added += result.rowCount;
        }
        return added;
    });

/**
 * Every guest name of the wedding, for spotting duplicates before an import.
 * @param {string} weddingId
 * @returns {Promise<string[]>}
 */
const findGuestNames = async (weddingId) => {
    const result = await db.query('SELECT name FROM guests WHERE wedding_id = $1;', [weddingId]);
    return result.rows.map((row) => row.name);
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @param {{name: string, rsvp: string, diet: string|null, plusOne: string|null, groupName: string|null, meal?: string|null, accessibility?: string|null}} values - Already validated.
 * @returns {Promise<{id: string, name: string}|null>}
 */
const updateGuest = async (
    id,
    weddingId,
    { name, rsvp, diet, plusOne, groupName = null, meal = null, accessibility = null }
) => {
    const result = await db.query(
        `UPDATE guests SET name = $3, rsvp = $4, diet = $5, plus_one = $6, group_name = $7, meal = $8, accessibility = $9,
             rsvp_answered_at = CASE WHEN rsvp = $4 THEN rsvp_answered_at END
         WHERE id = $1 AND wedding_id = $2
         RETURNING id, name;`,
        [id, weddingId, name, rsvp, diet, plusOne, groupName, meal, accessibility]
    );
    return result.rows[0] ?? null;
};

/**
 * Sets only the RSVP status (the one-click status button).
 * @param {string} id
 * @param {string} weddingId
 * @param {string} rsvp - Already validated.
 * @returns {Promise<{id: string, name: string, rsvp: string}|null>}
 */
const updateGuestRsvp = async (id, weddingId, rsvp) => {
    const result = await db.query(
        `UPDATE guests
         SET rsvp = $3,
             -- A status the couple changes is no longer the guest's own online answer.
             rsvp_answered_at = CASE WHEN rsvp = $3 THEN rsvp_answered_at END
         WHERE id = $1 AND wedding_id = $2 RETURNING id, name, rsvp;`,
        [id, weddingId, rsvp]
    );
    return result.rows[0] ?? null;
};

/**
 * @param {string} id
 * @param {string} weddingId
 * @returns {Promise<string|null>} The deleted row's name (for the activity log), or null when it is not in this wedding.
 */
const deleteGuest = async (id, weddingId) => {
    const result = await db.query('DELETE FROM guests WHERE id = $1 AND wedding_id = $2 RETURNING name;', [
        id,
        weddingId
    ]);
    return result.rows[0]?.name ?? null;
};

export {
    addGuestsIfMissing,
    findGuestNames,
    findGuests,
    findGuestStats,
    findGuest,
    createGuest,
    updateGuest,
    updateGuestRsvp,
    deleteGuest,
    findMealSummary,
    findMealOptions
};
