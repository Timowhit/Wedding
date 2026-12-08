import { NAV_ICON_LIMIT } from '../constants.js';
import db, { withTransaction } from './db.js';

// Account-owned: every query is scoped by the signed-in person's user_id. Lists never load `data`.

/**
 * The person's own uploaded menu icons, oldest first.
 * @param {string} userId
 * @returns {Promise<Array<{id: string, name: string}>>}
 */
const findNavIcons = async (userId) => {
    const result = await db.query(`SELECT id, name FROM nav_icons WHERE user_id = $1 ORDER BY created_at, id;`, [
        userId
    ]);
    return result.rows;
};

/**
 * One of the person's uploaded icons, with its bytes, for showing it.
 * @param {string} id - nav_icons.id (already checked to be a UUID).
 * @param {string} userId
 * @returns {Promise<{content_type: string, size: number, data: Buffer}|null>} Null when it is not theirs.
 */
const findNavIconImage = async (id, userId) => {
    const result = await db.query(`SELECT content_type, size, data FROM nav_icons WHERE id = $1 AND user_id = $2;`, [
        id,
        userId
    ]);
    return result.rows[0] ?? null;
};

/**
 * Stores an uploaded icon unless the person already has NAV_ICON_LIMIT. Locks the person's icons
 * first, so two uploads at the same moment can't both squeeze past the limit.
 * @param {string} userId
 * @param {{name: string, contentType: string, data: Buffer}} icon - Already validated.
 * @returns {Promise<{id: string}|{full: true}>}
 * @throws {Error} A check-constraint error (23514) if the type or size slipped past validation.
 */
const addNavIcon = async (userId, { name, contentType, data }) =>
    withTransaction(async (client) => {
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('nav-icons:user:' || $1));`, [userId]);
        const count = await client.query(`SELECT count(*)::int AS n FROM nav_icons WHERE user_id = $1;`, [userId]);
        if (count.rows[0].n >= NAV_ICON_LIMIT) return { full: true };
        const result = await client.query(
            `INSERT INTO nav_icons (user_id, name, content_type, size, data) VALUES ($1, $2, $3, $4, $5) RETURNING id;`,
            [userId, name, contentType, data.length, data]
        );
        return result.rows[0];
    });

/**
 * Deletes one of the person's icons and, in the same transaction, sets any menu group that showed
 * it back to its usual icon (its entry in users.nav_prefs `icons` is removed).
 * @param {string} id - nav_icons.id (already checked to be a UUID).
 * @param {string} userId
 * @returns {Promise<boolean>} False when no such icon is theirs.
 */
const deleteNavIcon = async (id, userId) =>
    withTransaction(async (client) => {
        const deleted = await client.query(`DELETE FROM nav_icons WHERE id = $1 AND user_id = $2 RETURNING id;`, [
            id,
            userId
        ]);
        if (deleted.rowCount === 0) return false;
        await client.query(
            `UPDATE users
                SET nav_prefs = jsonb_set(
                        nav_prefs, '{icons}',
                        (SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
                           FROM jsonb_each(nav_prefs -> 'icons') WHERE value <> to_jsonb($2::text)))
              WHERE id = $1 AND jsonb_typeof(nav_prefs -> 'icons') = 'object';`,
            [userId, deleted.rows[0].id]
        );
        return true;
    });

export { addNavIcon, deleteNavIcon, findNavIconImage, findNavIcons };
