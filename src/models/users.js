import db from './db.js';

// Columns that are safe to load into a session or a view. Never includes password_hash.
const PUBLIC_COLUMNS = `id, email, display_name, avatar_url, language, created_at, account_type, founding_number, founding_pct,
                        business_name, theme_palette, theme_mode, theme_colors, reminder_emails,
                        reminder_days, reminder_frequency, reminder_kinds, is_trial, trial_ends_at, plan,
                        billing_interval, subscription_status, current_period_end, cancel_at_period_end,
                        stripe_customer_id, subscription_id, nav_prefs, notify_kinds, rsvp_email_mode, sidebar_open,
                        menu_live, monthly_hours, assistants_void_invoices, invoice_currency`;

// The planning company a person is in (at most one), with whether its administrator's
// subscription covers them (planAccess). Read on every request, so leaving or a lapsed plan applies at once.
const AGENCY_OF_USER = `(SELECT json_build_object('id', ag.id, 'name', ag.name, 'role', am.role,
                                'adminPlan', admin.plan, 'adminStatus', admin.subscription_status)
                           FROM agency_members am
                           JOIN agencies ag ON ag.id = am.agency_id
                           JOIN agency_members adm ON adm.agency_id = ag.id AND adm.role = 'admin'
                           JOIN users admin ON admin.id = adm.user_id
                          WHERE am.user_id = users.id)`;

/**
 * The user's public columns plus `agency` (their planning company, or null).
 * @param {string} id - users.id (UUID).
 * @returns {Promise<{id: string, email: string, display_name: string|null, avatar_url: string|null, language: string}|null>}
 */
const findUserById = async (id) => {
    const result = await db.query(`SELECT ${PUBLIC_COLUMNS}, ${AGENCY_OF_USER} AS agency FROM users WHERE id = $1;`, [
        id
    ]);
    return result.rows[0] ?? null;
};

/**
 * Looks a user up by email for login. Includes password_hash: only the auth controller uses this.
 * @param {string} email - Already lower-cased and trimmed.
 * @returns {Promise<Object|null>} The user row with password_hash, or null.
 */
const findUserForLogin = async (email) => {
    const result = await db.query(`SELECT ${PUBLIC_COLUMNS}, password_hash FROM users WHERE email = $1;`, [email]);
    return result.rows[0] ?? null;
};

/**
 * Returns only the password hash (for the change-password check).
 * @param {string} id
 * @returns {Promise<string|null>}
 */
const findPasswordHash = async (id) => {
    const result = await db.query('SELECT password_hash FROM users WHERE id = $1;', [id]);
    return result.rows[0]?.password_hash ?? null;
};

/**
 * Creates a password account.
 * @param {{email: string, passwordHash: string, displayName: string, language: string, accountType?: 'couple'|'planner', businessName?: string|null}} values - Already validated.
 * @param {import('pg').PoolClient|typeof db} [client] - Pass a transaction client to join a transaction.
 * @returns {Promise<Object>} The new user (public columns).
 * @throws {Error} With code 23505 if the email is already registered.
 */
const createUser = async (
    { email, passwordHash, displayName, language, accountType = 'couple', businessName = null },
    client = db
) => {
    const result = await client.query(
        `INSERT INTO users (email, password_hash, display_name, language, account_type, business_name)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${PUBLIC_COLUMNS};`,
        [email, passwordHash, displayName, language, accountType, businessName]
    );
    return result.rows[0];
};

/**
 * Finds or creates the account for a Google sign-in. An existing account with the same email
 * is linked rather than duplicated; callers must only pass an email Google has verified.
 * @param {{googleId: string, email: string, displayName: string|null, avatarUrl: string|null, language: string, accountType?: 'couple'|'planner'}} profile
 *        accountType only applies when a new account is created.
 * @param {import('pg').PoolClient|typeof db} [client]
 * @returns {Promise<{user: Object, created: boolean}>}
 */
const upsertGoogleUser = async (
    { googleId, email, displayName, avatarUrl, language, accountType = 'couple' },
    client = db
) => {
    const existing = await client.query(`SELECT ${PUBLIC_COLUMNS} FROM users WHERE google_id = $1;`, [googleId]);
    if (existing.rows[0]) return { user: existing.rows[0], created: false };

    // Two separate steps: a single UPDATE matching "google_id OR email" could hit two rows.
    const linked = await client.query(
        `UPDATE users
         SET google_id = $1,
             avatar_url = COALESCE(avatar_url, $3),
             display_name = COALESCE(display_name, $4)
         WHERE email = $2 AND google_id IS NULL
         RETURNING ${PUBLIC_COLUMNS};`,
        [googleId, email, avatarUrl, displayName]
    );
    if (linked.rows[0]) return { user: linked.rows[0], created: false };

    const inserted = await client.query(
        `INSERT INTO users (email, google_id, display_name, avatar_url, language, account_type)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING ${PUBLIC_COLUMNS};`,
        [email, googleId, displayName, avatarUrl, language, accountType]
    );
    return { user: inserted.rows[0], created: true };
};

/**
 * Updates the profile fields a user can edit.
 * @param {string} id
 * @param {{displayName: string, language: string}} values - Already validated.
 * @returns {Promise<Object|null>} The updated user, or null if it no longer exists.
 */
const updateProfile = async (id, { displayName, language }) => {
    const result = await db.query(
        `UPDATE users SET display_name = $2, language = $3 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`,
        [id, displayName, language]
    );
    return result.rows[0] ?? null;
};

/**
 * Saves only the language preference (the language switcher).
 * @param {string} id
 * @param {string} language - A supported language code.
 * @returns {Promise<void>}
 */
const updateLanguage = async (id, language) => {
    await db.query('UPDATE users SET language = $2 WHERE id = $1;', [id, language]);
};

/**
 * Changes the email a person signs in with and receives mail at (CLD-030).
 * @param {string} id
 * @param {string} email - Already validated and lowercased.
 * @returns {Promise<Object|null>} The updated user (public columns), or null if it no longer exists.
 * @throws {Error} PG_ERRORS.UNIQUE_VIOLATION when another account has that email.
 */
const updateEmail = async (id, email) => {
    const result = await db.query(`UPDATE users SET email = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`, [
        id,
        email
    ]);
    return result.rows[0] ?? null;
};

/**
 * @param {string} id
 * @param {string} passwordHash - From utils/password.js hashPassword.
 * @returns {Promise<void>}
 */
const updatePasswordHash = async (id, passwordHash) => {
    await db.query('UPDATE users SET password_hash = $2 WHERE id = $1;', [id, passwordHash]);
};

/**
 * Saves a user's own colour theme. Custom colours are kept when another palette is chosen, so
 * switching back to "custom" brings them back.
 * @param {string} id
 * @param {{palette: string, mode: string, colors: string|null}} values - Already validated; colors is a custom colours key or null to keep the saved one.
 * @returns {Promise<Object|null>} The updated user (public columns).
 */
const updateAppearance = async (id, { palette, mode, colors }) => {
    const result = await db.query(
        `UPDATE users SET theme_palette = $2, theme_mode = $3, theme_colors = COALESCE($4, theme_colors)
         WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`,
        [id, palette, mode, colors ?? null]
    );
    return result.rows[0] ?? null;
};

/**
 * A person's arrangement of the Settings page (raw; clean it with normaliseSettingsLayout).
 * Read only by the Settings page, so it is not part of the session user.
 * @param {string} id
 * @returns {Promise<object>} The stored JSON, `{}` when never arranged.
 */
const findSettingsLayout = async (id) => {
    const result = await db.query('SELECT settings_layout FROM users WHERE id = $1;', [id]);
    return result.rows[0]?.settings_layout ?? {};
};

/**
 * Saves a person's arrangement of the Settings page (already checked by validateSettingsLayout);
 * `{}` puts it back as it started.
 * @param {string} id
 * @param {object} layout
 * @returns {Promise<void>}
 */
const updateSettingsLayout = async (id, layout) => {
    await db.query('UPDATE users SET settings_layout = $2 WHERE id = $1;', [id, layout]);
};

/**
 * Remembers whether the person keeps the side header shown or minimized.
 * @param {string} id
 * @param {boolean} open
 * @returns {Promise<Object|null>} The user (public columns), or null if missing.
 */
const updateSidebar = async (id, open) => {
    const result = await db.query(`UPDATE users SET sidebar_open = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`, [
        id,
        open
    ]);
    return result.rows[0] ?? null;
};

/**
 * Remembers when the person's menu changes show on Settings > Menu: straight away (true) or after
 * a reload (false). Asked the first time they move a page to another group.
 * @param {string} id
 * @param {boolean} live
 * @returns {Promise<Object|null>} The user (public columns), or null if missing.
 */
const updateMenuLive = async (id, live) => {
    const result = await db.query(`UPDATE users SET menu_live = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`, [
        id,
        live
    ]);
    return result.rows[0] ?? null;
};

/**
 * Saves a person's menu choices (already cleaned by validateNavPrefs); `{}` puts the menu back.
 * @param {string} id
 * @param {object} prefs
 * @returns {Promise<Object|null>} The user (public columns), or null if missing.
 */
const updateNavPrefs = async (id, prefs) => {
    const result = await db.query(`UPDATE users SET nav_prefs = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`, [
        id,
        JSON.stringify(prefs)
    ]);
    return result.rows[0] ?? null;
};

/**
 * Saves a planner's business details: name, hours a month, whether their assistants may void
 * and delete invoices (CLD-056), and the currency new invoices copy (CLD-035). Only planner accounts are updated. (Company colours are the
 * planner's own palette, saved by updateAppearance.)
 * @param {string} id
 * @param {{businessName: string|null, monthlyHours?: number|null, assistantsVoidInvoices?: boolean, invoiceCurrency?: string}} values - Already validated.
 * @returns {Promise<Object|null>} The updated user, or null when the account is not a planner.
 */
const updateBusiness = async (
    id,
    { businessName, monthlyHours = null, assistantsVoidInvoices = true, invoiceCurrency = 'USD' }
) => {
    const result = await db.query(
        `UPDATE users SET business_name = $2, monthly_hours = $3, assistants_void_invoices = $4, invoice_currency = $5
         WHERE id = $1 AND account_type = 'planner'
         RETURNING ${PUBLIC_COLUMNS};`,
        [id, businessName, monthlyHours, assistantsVoidInvoices, invoiceCurrency]
    );
    return result.rows[0] ?? null;
};

/**
 * Turns a couple account into a planner account. Existing weddings are untouched (a wedding only
 * becomes a planner wedding when a planner creates or takes it over). No founding number is given
 * here: that happens with the planner's first planner wedding.
 * @param {string} id
 * @param {import('pg').PoolClient|typeof db} [client]
 * @returns {Promise<Object|null>} The updated user, or null when it does not exist.
 */
const upgradeToPlanner = async (id, client = db) => {
    const result = await client.query(
        `UPDATE users SET account_type = 'planner' WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`,
        [id]
    );
    return result.rows[0] ?? null;
};

/**
 * Switches the daily reminder email on or off.
 * @param {string} id
 * @param {boolean} on
 * @returns {Promise<object|null>} The updated public row, or null if there is no such user.
 */
const setReminderEmails = async (id, on) => {
    const result = await db.query(`UPDATE users SET reminder_emails = $2 WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`, [
        id,
        on
    ]);
    return result.rows[0] ?? null;
};

/**
 * Saves the reminder choices: on or off, days ahead, daily or weekly, and which kinds.
 * @param {string} id
 * @param {{on: boolean, days: number, frequency: string, kinds: string[]}} prefs - Already validated.
 * @returns {Promise<object|null>} The updated public row, or null if there is no such user.
 */
const setReminderPreferences = async (id, { on, days, frequency, kinds }) => {
    const result = await db.query(
        `UPDATE users SET reminder_emails = $2, reminder_days = $3, reminder_frequency = $4, reminder_kinds = $5
         WHERE id = $1 RETURNING ${PUBLIC_COLUMNS};`,
        [id, on, days, frequency, kinds]
    );
    return result.rows[0] ?? null;
};

/**
 * A person's own version of the booked-vendor tasks (CLD-051), as saved; `{}` means the standard ones.
 * @param {string} id
 * @returns {Promise<object|null>} users.vendor_task_prefs, or null if there is no such user.
 */
const findVendorTaskPrefs = async (id) => {
    const result = await db.query('SELECT vendor_task_prefs FROM users WHERE id = $1;', [id]);
    return result.rows[0]?.vendor_task_prefs ?? null;
};

/**
 * The booked-vendor task choices that apply in a wedding: the booker's own when they own it,
 * otherwise those of its first owner (a planner's, when an assistant or the couple books), so
 * everyone working on a wedding gets the same tasks.
 * @param {string} weddingId
 * @param {string} bookerId - The signed-in person changing the vendor.
 * @param {import('pg').PoolClient|typeof db} [client]
 * @returns {Promise<object|null>} users.vendor_task_prefs, or null when the wedding has no owner.
 */
const findWeddingVendorTaskPrefs = async (weddingId, bookerId, client = db) => {
    const result = await client.query(
        `SELECT u.vendor_task_prefs
         FROM wedding_members wm JOIN users u ON u.id = wm.user_id
         WHERE wm.wedding_id = $1 AND wm.role = 'owner'
         ORDER BY (u.id = $2) DESC, wm.joined_at, u.id
         LIMIT 1;`,
        [weddingId, bookerId]
    );
    return result.rows[0]?.vendor_task_prefs ?? null;
};

/**
 * Saves a person's own version of the booked-vendor tasks.
 * @param {string} id
 * @param {object} prefs - Already validated: `{ <task key>: { on, text, days } }`.
 * @returns {Promise<object|null>} What was saved, or null if there is no such user.
 */
const setVendorTaskPrefs = async (id, prefs) => {
    const result = await db.query(
        'UPDATE users SET vendor_task_prefs = $2 WHERE id = $1 RETURNING vendor_task_prefs;',
        [id, JSON.stringify(prefs)]
    );
    return result.rows[0]?.vendor_task_prefs ?? null;
};

export {
    updateEmail,
    AGENCY_OF_USER,
    setReminderEmails,
    setReminderPreferences,
    upgradeToPlanner,
    updateAppearance,
    updateBusiness,
    findUserById,
    findUserForLogin,
    findPasswordHash,
    createUser,
    upsertGoogleUser,
    updateProfile,
    updateLanguage,
    updatePasswordHash,
    updateNavPrefs,
    updateSidebar,
    updateMenuLive,
    findSettingsLayout,
    updateSettingsLayout,
    findVendorTaskPrefs,
    findWeddingVendorTaskPrefs,
    setVendorTaskPrefs
};
