import { toSessionUser } from '../middleware/auth.js';
import { updateNavPrefs } from '../models/users.js';
import { setFlash } from '../utils/flash.js';
import { navContext, navFormRows, navItemsFor } from '../utils/nav.js';
import { NAV_LIMITS, addNavGroup, validateNavPrefs } from '../validators/nav.js';

const COLUMN_KEYS = {
    label: 'navSettings.colName',
    group: 'navSettings.colGroup',
    order: 'navSettings.colPosition',
    key: 'navSettings.colShortcut'
};
const GROUP_COLUMN_KEYS = {
    group_label: 'navSettings.groupName',
    group_order: 'navSettings.groupPosition',
    remove_group: 'navSettings.removeGroup'
};
const FIELD_PATTERN = /^(group_label|group_order|remove_group|label|group|order|key)_(.+)$/;

/**
 * Names each error's control for the summary ("Shortcut for Vendors"), as the form's fields have no
 * field.* key. `groups` are the form's groups, for the names of the person's own groups.
 */
const labelErrors = (req, errors, groups) =>
    errors.map((error) => {
        const [, column, id] = error.field.match(FIELD_PATTERN) ?? [];
        if (GROUP_COLUMN_KEYS[column]) {
            const group = groups.find((candidate) => candidate.id === id);
            const page = group?.label ?? req.t(`nav.group.${id}`);
            return { ...error, label: req.t('navSettings.fieldOf', { field: req.t(GROUP_COLUMN_KEYS[column]), page }) };
        }
        return {
            ...error,
            label: req.t('navSettings.fieldOf', { field: req.t(COLUMN_KEYS[column]), page: req.t(`nav.${id}`) })
        };
    });

const renderNavigation = (req, res, { status = 200, values = null, errors = [], newGroup = null } = {}) => {
    const form = navFormRows({ prefs: req.session.user.navPrefs, context: navContext(res.locals) });
    res.status(status).render('settings-navigation', {
        title: req.t('navSettings.title'),
        groups: form.groups,
        values: values ?? form.values,
        errors: labelErrors(req, errors, form.groups),
        removedGroups: form.removed.map((id) => ({ id, name: req.t(`nav.group.${id}`) })),
        newGroup: {
            values: newGroup?.values ?? { label: '' },
            errors: (newGroup?.errors ?? []).map((error) => ({ ...error, label: req.t('navSettings.groupName') }))
        },
        limits: NAV_LIMITS
    });
};

/** GET /settings/navigation: the person's own menu (hide, rename, move, pin, shortcuts). */
const showNavigation = (req, res) => renderNavigation(req, res);

const saveAndReturn = async (req, res, prefs, flashKey, target = '/settings/navigation') => {
    const updated = await updateNavPrefs(req.session.user.id, prefs);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    setFlash(req, 'success', flashKey);
    res.redirect(target);
};

/**
 * POST /settings/navigation. The page auto-saves it (public/js/autosave.js), asking for JSON:
 * `{ saved: true }`, or a 400 naming each field to fix. Removing a group is never auto-saved: the
 * page holds it for the Save button, which posts the form as usual.
 */
const processNavigation = async (req, res) => {
    const items = navItemsFor(navContext(res.locals));
    const { values, data, errors } = validateNavPrefs(req.body, { items, current: req.session.user.navPrefs });
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    if (errors.length > 0) {
        if (!wantsJson) return renderNavigation(req, res, { status: 400, values, errors });
        const form = navFormRows({ prefs: req.session.user.navPrefs, context: navContext(res.locals) });
        const messages = labelErrors(req, errors, form.groups).map(
            (error) => `${error.label}: ${req.t(error.key, error.vars)}`
        );
        return res.status(400).json({ saved: false, errors: messages });
    }
    if (!wantsJson) return saveAndReturn(req, res, data, 'navSettings.saved');
    const updated = await updateNavPrefs(req.session.user.id, data);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    return res.json({ saved: true });
};

/**
 * POST /settings/navigation/groups: a group of the person's own, empty, after the others; or, with
 * `restore`, a removed built-in group back on the form.
 */
const processAddNavGroup = async (req, res) => {
    const { values, data, errors, id } = addNavGroup(req.body, { current: req.session.user.navPrefs });
    if (errors.length > 0) return renderNavigation(req, res, { status: 400, newGroup: { values, errors } });
    const flashKey = req.body.restore === undefined ? 'navSettings.groupAdded' : 'navSettings.groupRestored';
    return saveAndReturn(req, res, data, flashKey, `/settings/navigation#nav-group-${id}`);
};

/** POST /settings/navigation/reset: the menu as it started. */
const processResetNavigation = (req, res) => saveAndReturn(req, res, {}, 'navSettings.resetDone');

export { showNavigation, processNavigation, processResetNavigation, processAddNavGroup };
