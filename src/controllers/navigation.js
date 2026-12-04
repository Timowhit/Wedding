import { toSessionUser } from '../middleware/auth.js';
import { updateNavPrefs } from '../models/users.js';
import { setFlash } from '../utils/flash.js';
import { navContext, navFormRows, navItemsFor } from '../utils/nav.js';
import { NAV_LIMITS, validateNavPrefs } from '../validators/nav.js';

const COLUMN_KEYS = {
    label: 'navSettings.colName',
    group: 'navSettings.colGroup',
    order: 'navSettings.colPosition',
    key: 'navSettings.colShortcut'
};
const FIELD_PATTERN = /^(group_label|group_order|label|group|order|key)_(.+)$/;

/** Names each error's control for the summary ("Shortcut for Vendors"), as the form's fields have no field.* key. */
const labelErrors = (req, errors) =>
    errors.map((error) => {
        const [, column, id] = error.field.match(FIELD_PATTERN) ?? [];
        if (column === 'group_label' || column === 'group_order') {
            const field = req.t(column === 'group_label' ? 'navSettings.groupName' : 'navSettings.groupPosition');
            return { ...error, label: req.t('navSettings.fieldOf', { field, page: req.t(`nav.group.${id}`) }) };
        }
        return {
            ...error,
            label: req.t('navSettings.fieldOf', { field: req.t(COLUMN_KEYS[column]), page: req.t(`nav.${id}`) })
        };
    });

const renderNavigation = (req, res, { status = 200, values = null, errors = [] } = {}) => {
    const form = navFormRows({ prefs: req.session.user.navPrefs, context: navContext(res.locals) });
    res.status(status).render('settings-navigation', {
        title: req.t('navSettings.title'),
        groups: form.groups,
        values: values ?? form.values,
        errors: labelErrors(req, errors),
        limits: NAV_LIMITS
    });
};

/** GET /settings/navigation: the person's own menu (hide, rename, move, pin, shortcuts). */
const showNavigation = (req, res) => renderNavigation(req, res);

const saveAndReturn = async (req, res, prefs, flashKey) => {
    const updated = await updateNavPrefs(req.session.user.id, prefs);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    setFlash(req, 'success', flashKey);
    res.redirect('/settings/navigation');
};

/** POST /settings/navigation */
const processNavigation = async (req, res) => {
    const items = navItemsFor(navContext(res.locals));
    const { values, data, errors } = validateNavPrefs(req.body, { items, current: req.session.user.navPrefs });
    if (errors.length > 0) return renderNavigation(req, res, { status: 400, values, errors });
    return saveAndReturn(req, res, data, 'navSettings.saved');
};

/** POST /settings/navigation/reset: the menu as it started. */
const processResetNavigation = (req, res) => saveAndReturn(req, res, {}, 'navSettings.resetDone');

export { showNavigation, processNavigation, processResetNavigation };
