import { NAV_ICON_LIMIT, NAV_ICON_MAX_KB } from '../constants.js';
import { toSessionUser } from '../middleware/auth.js';
import { addNavIcon, deleteNavIcon, findNavIconImage, findNavIcons } from '../models/nav-icons.js';
import { findUserById, updateMenuLive, updateNavPrefs, updateSidebar } from '../models/users.js';
import { setFlash } from '../utils/flash.js';
import { defaultShortcuts, navContext, navFormRows, navItemsFor } from '../utils/nav.js';
import { NAV_ICONS, NAV_ICON_NAMES } from '../utils/nav-icons.js';
import { isLocalPath } from '../utils/session.js';
import { isUuid, readText } from '../validators/common.js';
import {
    NAV_LIMITS,
    addNavGroup,
    validateMenuLive,
    validateNavIconUpload,
    validateNavPrefs
} from '../validators/nav.js';

// An uploaded icon never changes (a new upload gets a new id), so the browser may keep it a day.
const ICON_CACHE_SECONDS = 24 * 60 * 60;

const COLUMN_KEYS = {
    label: 'navSettings.colName',
    group: 'navSettings.colGroup',
    order: 'navSettings.colPosition',
    pin: 'navSettings.colPin',
    key: 'navSettings.colShortcut'
};
const GROUP_COLUMN_KEYS = {
    group_label: 'navSettings.groupName',
    group_order: 'navSettings.groupPosition',
    remove_group: 'navSettings.removeGroup'
};
// What the page is told about the person's answer to "when should my menu changes show?".
const MENU_LIVE_STATES = new Map([
    [true, 'now'],
    [false, 'reload']
]);
const GROUP_ICON_KEY = 'navSettings.groupIcon';
const FIELD_PATTERN = /^(group_label|group_order|remove_group|icon|label|group|order|pin|key)_(.+)$/;

/**
 * Names each error's control for the summary ("Shortcut for Vendors"), as the form's fields have no
 * field.* key. `groups` are the form's groups, for the names of the person's own groups.
 */
const labelErrors = (req, errors, groups) =>
    errors.map((rawError) => {
        // "The page “Budget” already uses this shortcut": the page by the name the person gave it.
        const pageId = rawError.vars?.pageId;
        const error = pageId
            ? {
                  ...rawError,
                  vars: {
                      ...rawError.vars,
                      page: req.session.user.navPrefs?.labels?.[pageId] ?? req.t(`nav.${pageId}`)
                  }
              }
            : rawError;
        const [, column, id] = error.field.match(FIELD_PATTERN) ?? [];
        const groupColumn = column === 'icon' ? GROUP_ICON_KEY : GROUP_COLUMN_KEYS[column];
        if (groupColumn) {
            const group = groups.find((candidate) => candidate.id === id);
            const page = group?.label ?? req.t(`nav.group.${id}`);
            // "Day-of: Move its pages to another group first." (the tick's own words read oddly here).
            if (column === 'remove_group') return { ...error, label: page };
            return { ...error, label: req.t('navSettings.fieldOf', { field: req.t(groupColumn), page }) };
        }
        return {
            ...error,
            label: req.t('navSettings.fieldOf', { field: req.t(COLUMN_KEYS[column]), page: req.t(`nav.${id}`) })
        };
    });

/**
 * The form's groups with each page shown in the group its submitted select names, so after a
 * refused save a moved page sits under the group its select shows (CLD-038). A page whose
 * submitted group is not on the form stays where it was; pages keep their order otherwise.
 */
const groupBySubmitted = (groups, values) => {
    if (!values?.items) return groups;
    const ids = new Set(groups.map((group) => group.id));
    const target = (item, group) => {
        const chosen = values.items[item.id]?.group;
        return ids.has(chosen) ? chosen : group.id;
    };
    const items = groups.flatMap((group) => group.items.map((item) => ({ item, to: target(item, group) })));
    return groups.map((group) => ({
        ...group,
        items: items.filter((entry) => entry.to === group.id).map((entry) => entry.item)
    }));
};

const renderNavigation = async (
    req,
    res,
    { status = 200, values = null, errors = [], newGroup = null, iconErrors = [] } = {}
) => {
    const prefs = req.session.user.navPrefs;
    const context = navContext(res.locals);
    const form = navFormRows({ prefs, context });
    const uploads = await findNavIcons(req.session.user.id);
    res.status(status).render('settings-navigation', {
        // Shown in each empty shortcut field, so people see the keys a page already answers to.
        defaultKeys: defaultShortcuts({ prefs, context, groupName: (group) => group.label ?? req.t(group.key) }),
        title: req.t('navSettings.title'),
        groups: groupBySubmitted(form.groups, values),
        values: values ?? form.values,
        errors: labelErrors(req, errors, form.groups),
        removedGroups: form.removed.map((id) => ({ id, name: req.t(`nav.group.${id}`) })),
        newGroup: {
            values: newGroup?.values ?? { label: '' },
            errors: (newGroup?.errors ?? []).map((error) => ({ ...error, label: req.t('navSettings.groupName') }))
        },
        limits: NAV_LIMITS,
        // When the person's changes show here: 'now', 'reload', or 'ask' on their first move.
        menuLive: MENU_LIVE_STATES.get(req.session.user.menuLive) ?? 'ask',
        // The icon choices: the library (translated names) and the person's own uploads.
        iconLibrary: NAV_ICON_NAMES.map((name) => ({ name, label: req.t(`navIcons.${name}`), paths: NAV_ICONS[name] })),
        iconUploads: uploads,
        iconLimits: { count: NAV_ICON_LIMIT, kb: NAV_ICON_MAX_KB },
        iconErrors: iconErrors.map((error) => ({ ...error, label: req.t('navSettings.iconFile') }))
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
    const uploads = (await findNavIcons(req.session.user.id)).map((icon) => icon.id);
    const { values, data, errors } = validateNavPrefs(req.body, {
        items,
        current: req.session.user.navPrefs,
        uploads
    });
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
    // The add button belongs to the menu form, so what was changed there is saved with the new
    // group rather than lost. A post without the menu's fields (an older page) adds the group alone.
    let current = req.session.user.navPrefs;
    let menu = null;
    if ('shortcuts_on_form' in req.body) {
        const items = navItemsFor(navContext(res.locals));
        const uploads = (await findNavIcons(req.session.user.id)).map((icon) => icon.id);
        menu = validateNavPrefs(req.body, { items, current, uploads });
        current = menu.data;
    }
    const { values, data, errors, id } = addNavGroup(req.body, { current });
    if (errors.length > 0 || menu?.errors.length > 0)
        return renderNavigation(req, res, {
            status: 400,
            values: menu?.values,
            errors: menu?.errors ?? [],
            newGroup: { values, errors }
        });
    const flashKey = req.body.restore === undefined ? 'navSettings.groupAdded' : 'navSettings.groupRestored';
    return saveAndReturn(req, res, data, flashKey, `/settings/navigation#nav-group-${id}`);
};

/**
 * POST /settings/navigation/live: whether the person's menu changes show straight away or after a
 * reload. The page asks it the first time a page moves to another group and sends the answer in
 * the background (JSON); the same choice on the page posts as a form.
 */
const processMenuLive = async (req, res) => {
    const { data, errors } = validateMenuLive(req.body);
    const wantsJson = req.accepts(['html', 'json']) === 'json';
    if (errors.length > 0) {
        if (wantsJson) return res.status(400).json({ saved: false, errors: errors.map((error) => req.t(error.key)) });
        setFlash(req, 'error', errors[0].key);
        return res.redirect('/settings/navigation');
    }
    const updated = await updateMenuLive(req.session.user.id, data.live);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    if (wantsJson) return res.json({ saved: true, live: data.live });
    setFlash(req, 'success', 'navSettings.liveSaved');
    res.redirect('/settings/navigation');
};

/** POST /settings/navigation/reset: the menu as it started. */
const processResetNavigation = (req, res) => saveAndReturn(req, res, {}, 'navSettings.resetDone');

/**
 * POST /settings/navigation/icons: one picture of the person's own to use as a group icon (checked
 * by its content and size). It is theirs alone; choosing it for a group happens on the menu form.
 */
const processUploadNavIcon = async (req, res) => {
    const { data, errors } = validateNavIconUpload(req.file);
    if (req.uploadError === 'tooBig')
        errors.splice(0, errors.length, {
            field: 'icon',
            key: 'navSettings.iconTooBig',
            vars: { max: NAV_ICON_MAX_KB }
        });
    else if (req.uploadError === 'busy') errors.splice(0, errors.length, { field: 'icon', key: 'files.busy' });
    else if (req.uploadError) errors.splice(0, errors.length, { field: 'icon', key: 'files.unreadable' });
    if (errors.length > 0) return renderNavigation(req, res, { status: 400, iconErrors: errors });
    const added = await addNavIcon(req.session.user.id, {
        name: data.name,
        contentType: data.contentType,
        data: data.buffer
    });
    if (added.full) {
        const full = [{ field: 'icon', key: 'navSettings.iconsFull', vars: { max: NAV_ICON_LIMIT } }];
        return renderNavigation(req, res, { status: 400, iconErrors: full });
    }
    setFlash(req, 'success', 'navSettings.iconUploaded', { name: data.name });
    res.redirect('/settings/navigation#nav-icons');
};

/**
 * GET /settings/navigation/icons/:id: one of the signed-in person's own icons (anyone else's is a
 * 404). Never sniffed or run: only the stored picture types are served, sandboxed.
 */
const showNavIcon = async (req, res, next) => {
    const icon = isUuid(req.params.id) ? await findNavIconImage(req.params.id, req.session.user.id) : null;
    if (!icon) return next();
    res.set({
        'Content-Type': icon.content_type,
        'Content-Length': String(icon.size),
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': `private, max-age=${ICON_CACHE_SECONDS}`
    });
    res.end(icon.data);
};

/** POST /settings/navigation/icons/:id/delete: groups that showed it go back to their usual icon. */
const processDeleteNavIcon = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteNavIcon(req.params.id, req.session.user.id))) return next();
    const updated = await findUserById(req.session.user.id);
    if (updated) req.session.user = toSessionUser(updated);
    setFlash(req, 'success', 'navSettings.iconDeleted');
    res.redirect('/settings/navigation#nav-icons');
};

/**
 * POST /settings/sidebar: shows or minimizes the side header and remembers it on the account (the
 * groups inside still start closed on every page). The page's script sends it in the background
 * and gets JSON back; without script the form returns to the page it was sent from.
 */
const processSidebar = async (req, res) => {
    const open = readText(req.body?.open) === '1';
    const updated = await updateSidebar(req.session.user.id, open);
    if (!updated) throw new Error('Current user disappeared during update');
    req.session.user = toSessionUser(updated);
    if (req.accepts(['html', 'json']) === 'json') return res.json({ open });
    const returnTo = readText(req.body?.return_to);
    res.redirect(isLocalPath(returnTo) ? returnTo : '/');
};

export {
    processMenuLive,
    showNavigation,
    processNavigation,
    processResetNavigation,
    processAddNavGroup,
    processUploadNavIcon,
    showNavIcon,
    processDeleteNavIcon,
    processSidebar
};
