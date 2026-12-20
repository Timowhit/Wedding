import { NAV_GROUPS, NAV_ICON_MAX_BYTES, NAV_ICON_MAX_KB, NAV_ICON_NAME_MAX, NAV_ICON_TYPES } from '../constants.js';
import { cleanFileName, detectFileType } from '../utils/file-types.js';
import { DEFAULT_NAV_ICONS, NAV_ICONS } from '../utils/nav-icons.js';
import { collectErrors, checkText, isUuid, readText } from './common.js';

/** Limits on the menu choices. `order` is the highest position number the form takes. */
const NAV_LIMITS = { label: 30, order: 99, customGroups: 10 };

/** A group of the person's own: "c" and a number (ids are stored in their choices). */
const CUSTOM_GROUP_PATTERN = /^c[1-9]\d?$/;
const MAX_CUSTOM_NUMBER = 99;

/**
 * A shortcut is two keys pressed one after the other, each a letter or digit, stored as both
 * characters ("gb"). Shortcuts used to be "g" then one key, so one key on its own (stored before,
 * or typed on the form) still means "g" then that key.
 */
const SHORTCUT_PATTERN = /^[a-z0-9]{2}$/;
const SHORTCUT_LEGACY_PREFIX = 'g';
// Typed between the two keys ("g b", "g+b"), which people may write as they would say them.
const SHORTCUT_SEPARATORS = /[\s+]/g;

const GROUP_IDS = NAV_GROUPS.map((group) => group.id);
const ITEM_IDS = NAV_GROUPS.flatMap((group) => group.items.map((item) => item.id));
const ORDER_PATTERN = /^\d{1,2}$/;
const DEFAULT_GROUP = new Map(NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, group.id])));

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The known ids from `list`, once each, in their order. */
const knownIds = (list, known) =>
    Array.isArray(list) ? [...new Set(list.filter((id) => typeof id === 'string' && known.includes(id)))] : [];

/** The entries of `map` whose key is known and whose value is a name of the allowed length. */
const knownLabels = (map, known) =>
    Object.fromEntries(
        Object.entries(isObject(map) ? map : {})
            .filter(([id]) => known.includes(id))
            .map(([id, label]) => [id, typeof label === 'string' ? label.trim() : ''])
            .filter(([, label]) => label.length > 0 && label.length <= NAV_LIMITS.label)
    );

/** A group's icon: a library name, or the id of an icon the person uploaded (checked on saving). */
const isIconChoice = (value) => typeof value === 'string' && (Object.hasOwn(NAV_ICONS, value) || isUuid(value));

/** The library icon a group shows until the person picks one. */
const defaultIconOf = (groupId) => DEFAULT_NAV_ICONS[groupId] ?? DEFAULT_NAV_ICONS.custom;

/**
 * The stored form of a shortcut: two lower-case characters, or null when it is not usable.
 * @param {unknown} key - What was stored or typed: "gb", "G B", "g+b", or one key ("b" means "gb").
 * @returns {string|null}
 */
const toShortcut = (key) => {
    if (typeof key !== 'string') return null;
    const keys = key.toLowerCase().replace(SHORTCUT_SEPARATORS, '');
    const pair = keys.length === 1 ? `${SHORTCUT_LEGACY_PREFIX}${keys}` : keys;
    return SHORTCUT_PATTERN.test(pair) ? pair : null;
};

/**
 * Cleans stored menu choices (users.nav_prefs) before they are used or shown: unknown pages and
 * groups, repeats, unusable or shared shortcuts and over-long names are dropped, so a page removed
 * from the app (or a hand-edited row) can never break the menu.
 * @param {unknown} raw - The stored JSON.
 * Icons keep only known groups and a library name or an uploaded icon's id (lower case); whether
 * that upload still exists is checked when the form is saved and when an icon is deleted.
 * @returns {{groups: string[], custom: string[], removed: string[], layout: Object<string, string[]>, hidden: string[], pinned: string[], labels: Object<string, string>, groupLabels: Object<string, string>, keys: Object<string, string>, icons: Object<string, string>, shortcutsOff: boolean, lastCustom: number}}
 */
const normaliseNavPrefs = (raw) => {
    const prefs = isObject(raw) ? raw : {};
    const storedLabels = isObject(prefs.groupLabels) ? prefs.groupLabels : {};
    // A group of one's own needs a name: without one there would be nothing to call it.
    const custom = (Array.isArray(prefs.custom) ? [...new Set(prefs.custom)] : [])
        .filter((id) => typeof id === 'string' && CUSTOM_GROUP_PATTERN.test(id))
        .filter((id) => Object.keys(knownLabels({ [id]: storedLabels[id] }, [id])).length > 0)
        .slice(0, NAV_LIMITS.customGroups);
    const allGroups = [...GROUP_IDS, ...custom];
    const placed = new Set();
    const layout = {};
    for (const [groupId, list] of Object.entries(isObject(prefs.layout) ? prefs.layout : {})) {
        if (!allGroups.includes(groupId)) continue;
        // A page sits in one group: the first group that lists it wins.
        const items = knownIds(list, ITEM_IDS).filter((id) => !placed.has(id));
        items.forEach((id) => placed.add(id));
        if (items.length > 0) layout[groupId] = items;
    }
    const taken = new Set();
    const keys = {};
    for (const [id, stored] of Object.entries(isObject(prefs.keys) ? prefs.keys : {})) {
        const key = toShortcut(stored);
        if (!ITEM_IDS.includes(id) || key === null || taken.has(key)) continue;
        taken.add(key);
        keys[id] = key;
    }
    // A removed built-in group is only left off the menu form: if a page the person can open is
    // still in it (one they could not open when they removed it, say), the menu shows it again.
    const removed = knownIds(prefs.removed, GROUP_IDS);
    const icons = Object.fromEntries(
        Object.entries(isObject(prefs.icons) ? prefs.icons : {})
            .filter(([id, icon]) => allGroups.includes(id) && isIconChoice(icon))
            .map(([id, icon]) => [id, icon.toLowerCase()])
    );
    return {
        groups: knownIds(prefs.groups, allGroups),
        custom,
        removed,
        layout,
        hidden: knownIds(prefs.hidden, ITEM_IDS),
        pinned: knownIds(prefs.pinned, ITEM_IDS),
        labels: knownLabels(prefs.labels, ITEM_IDS),
        groupLabels: knownLabels(storedLabels, allGroups),
        keys,
        icons,
        // Shortcuts are on unless the person turned them off (screen-reader and voice users may).
        shortcutsOff: prefs.shortcutsOff === true,
        // The number of the last group of their own that was added, so a new one gets a fresh id.
        lastCustom: Math.max(
            Number.isInteger(prefs.lastCustom) && prefs.lastCustom > 0 && prefs.lastCustom <= MAX_CUSTOM_NUMBER
                ? prefs.lastCustom
                : 0,
            ...custom.map((id) => Number(id.slice(1)))
        )
    };
};

/**
 * Every group in the person's order (cleaned choices): the stored order, then the rest (built-in
 * groups in default order, then their own).
 * @param {ReturnType<typeof normaliseNavPrefs>} prefs
 * @returns {string[]}
 */
const groupOrderOf = (prefs) => [
    ...prefs.groups,
    ...[...GROUP_IDS, ...prefs.custom].filter((id) => !prefs.groups.includes(id))
];

/**
 * Every page in every group (whoever may open it), as the person's choices arrange them.
 * @param {ReturnType<typeof normaliseNavPrefs>} prefs - Cleaned choices.
 * @returns {Object<string, string[]>} Page ids by group id.
 */
const fullLayoutOf = (prefs) => {
    const placed = new Set(Object.values(prefs.layout).flat());
    return Object.fromEntries(
        [...GROUP_IDS, ...prefs.custom].map((groupId) => [
            groupId,
            [
                ...(prefs.layout[groupId] ?? []),
                ...ITEM_IDS.filter((id) => DEFAULT_GROUP.get(id) === groupId && !placed.has(id))
            ]
        ])
    );
};

/**
 * The groups on the menu settings form: each group that is the usual home of a page on the form,
 * or where the person has put one, so every page's row shows the group it is really in.
 * @param {unknown} prefs - Stored choices (cleaned here).
 * @param {Array<{id: string, group: string}>} items - The pages on the form.
 * @returns {string[]} Group ids, in the person's order.
 */
const formGroupIds = (prefs, items) => {
    const p = normaliseNavPrefs(prefs);
    const layout = fullLayoutOf(p);
    const ids = new Set(items.map((item) => item.id));
    const holdsFormPage = (groupId) => layout[groupId].some((id) => ids.has(id));
    return groupOrderOf(p).filter((groupId) =>
        p.removed.includes(groupId)
            ? holdsFormPage(groupId)
            : // Groups of one's own only where there are pages to arrange (not as a vendor here).
              (p.custom.includes(groupId) && items.length > 0) ||
              items.some((item) => item.group === groupId) ||
              holdsFormPage(groupId)
    );
};

/**
 * Whether a group holding `pages` can be removed: none of the person's pages (`formIds`) is in it,
 * and, for a group of their own (which is deleted), no page at all.
 * @param {string} groupId
 * @param {string[]} pages - Every page in the group (whoever may open it).
 * @param {Set<string>} formIds - The pages the person can arrange now.
 * @param {ReturnType<typeof normaliseNavPrefs>} prefs - Cleaned choices.
 * @returns {boolean}
 */
const isRemovable = (groupId, pages, formIds, prefs) =>
    prefs.custom.includes(groupId) ? pages.length === 0 : !pages.some((id) => formIds.has(id));

/**
 * Puts `replacements` into the places `list` gave to entries on the form, keeping every other entry
 * where it was; extra replacements go at the end. So saving the form never moves what was not on it.
 */
const refill = (list, onForm, replacements) => {
    const queue = [...replacements];
    const kept = list.flatMap((id) => (onForm(id) ? (queue.length > 0 ? [queue.shift()] : []) : [id]));
    return [...kept, ...queue];
};

/** Sorts `entries` ({id, order}) by the typed position, keeping the earlier order for ties. */
const byPosition = (entries) =>
    entries
        .map((entry, index) => ({ ...entry, index }))
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map((entry) => entry.id);

/**
 * The menu settings form. Each page the person can open has `label_<id>`, `group_<id>`,
 * `order_<id>`, `show_<id>`, `pin_<id>` and `key_<id>`; each group has `group_order_<id>` and
 * `group_label_<id>` and `icon_<id>`; `shortcuts` turns menu shortcuts on (`shortcuts_on_form` says the form had that box) (a library icon's name or one of `uploads`). Choices for pages
 * and groups not on the form (ones the person cannot open right now, e.g. planner pages without a
 * wedding) are kept as they were.
 * @param {object} body - req.body
 * @param {{items: Array<{id: string, group: string}>, current: unknown, uploads?: string[]}} options - The pages on the form
 *   (from navItemsFor, in default order), the stored choices and the ids of the person's own uploaded icons.
 * @returns {{values: {items: Object, groups: Object}, data: ReturnType<typeof normaliseNavPrefs>, errors: Array}}
 */
const validateNavPrefs = (body = {}, { items, current, uploads = [] }) => {
    const before = normaliseNavPrefs(current);
    const groupIds = formGroupIds(before, items);
    const formIds = new Set(items.map((item) => item.id));
    const { errors, fail } = collectErrors();

    const readOrder = (field) => {
        const text = readText(body[field]);
        if (ORDER_PATTERN.test(text) && Number(text) <= NAV_LIMITS.order) return Number(text);
        fail(field, 'navSettings.badOrder', { max: NAV_LIMITS.order });
        return NAV_LIMITS.order + 1;
    };

    const groups = {};
    for (const id of groupIds) {
        const label = readText(body[`group_label_${id}`]);
        // A form without the icon choice (an older page still open) keeps the icon as it was.
        const icon =
            body[`icon_${id}`] === undefined
                ? (before.icons[id] ?? defaultIconOf(id))
                : readText(body[`icon_${id}`]).toLowerCase();
        groups[id] = {
            label,
            order: readText(body[`group_order_${id}`]),
            remove: body[`remove_group_${id}`] === 'on',
            icon
        };
        checkText(fail, `group_label_${id}`, label, { max: NAV_LIMITS.label, required: before.custom.includes(id) });
        if (!Object.hasOwn(NAV_ICONS, icon) && !uploads.includes(icon)) fail(`icon_${id}`, 'validation.choice');
        groups[id].position = readOrder(`group_order_${id}`);
    }

    // Shortcuts kept for pages that are not on the form still count as taken.
    const taken = new Map(
        Object.entries(before.keys)
            .filter(([id]) => !formIds.has(id))
            .map(([id, key]) => [key, id])
    );
    const values = {};
    for (const item of items) {
        const { id } = item;
        const field = (name) => `${name}_${id}`;
        const entry = {
            label: readText(body[field('label')]),
            group: readText(body[field('group')]),
            order: readText(body[field('order')]),
            show: body[field('show')] === 'on',
            pin: body[field('pin')] === 'on',
            key: readText(body[field('key')]).toLowerCase()
        };
        values[id] = entry;
        checkText(fail, field('label'), entry.label, { max: NAV_LIMITS.label });
        if (!groupIds.includes(entry.group)) fail(field('group'), 'validation.choice');
        entry.position = readOrder(field('order'));
        // A pinned page sits at the top of the menu, which a hidden page never shows in.
        if (entry.pin && !entry.show) fail(field('pin'), 'navSettings.hiddenPinned');
        if (entry.key === '') continue;
        const key = toShortcut(entry.key);
        if (key === null) fail(field('key'), 'navSettings.badKey');
        // Names the page that has it: it may be one not on this form (see `taken` above).
        else if (taken.has(key)) fail(field('key'), 'navSettings.keyTaken', { pageId: taken.get(key) });
        else taken.set(key, id);
    }

    // A group is removed only once none of the person's pages is in it after this save. A removed
    // built-in group keeps pages they cannot open right now (and comes back if they can open one
    // later); a group of their own is deleted, so it must hold no page at all, or those pages would
    // silently go back to their usual group. Checked with the other mistakes, from what was sent.
    const fullBefore = fullLayoutOf(before);
    const removing = groupIds.filter((id) => groups[id].remove);
    for (const id of removing) {
        const after = [
            ...fullBefore[id].filter((page) => !formIds.has(page)),
            ...items.filter((item) => values[item.id].group === id).map((item) => item.id)
        ];
        if (!isRemovable(id, after, formIds, before)) fail(`remove_group_${id}`, 'navSettings.groupNotEmpty');
    }

    const shownValues = {
        shortcuts: body.shortcuts === 'on',
        items: Object.fromEntries(Object.entries(values).map(([id, { position: _position, ...rest }]) => [id, rest])),
        groups: Object.fromEntries(Object.entries(groups).map(([id, { position: _position, ...rest }]) => [id, rest]))
    };
    if (errors.length > 0) return { values: shownValues, data: before, errors };

    const allGroups = [...GROUP_IDS, ...before.custom];
    const kept = (list) => list.filter((id) => !formIds.has(id));
    const keptMap = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => !formIds.has(id)));
    const layout = Object.fromEntries(
        allGroups.map((groupId) => [
            groupId,
            refill(
                fullBefore[groupId],
                (id) => formIds.has(id),
                byPosition(
                    items
                        .filter((item) => values[item.id].group === groupId)
                        .map((item) => ({ id: item.id, order: values[item.id].position }))
                )
            )
        ])
    );
    const pickIds = (test) => items.filter((item) => test(values[item.id])).map((item) => item.id);
    const pickMap = (read) =>
        Object.fromEntries(items.map((item) => [item.id, read(values[item.id])]).filter(([, value]) => value !== ''));

    const data = normaliseNavPrefs({
        custom: before.custom.filter((id) => !removing.includes(id)),
        removed: [...before.removed, ...removing.filter((id) => GROUP_IDS.includes(id))],
        groups: refill(
            groupOrderOf(before),
            (id) => groupIds.includes(id),
            byPosition(groupIds.map((id) => ({ id, order: groups[id].position })))
        ),
        layout,
        hidden: [...pickIds((entry) => !entry.show), ...kept(before.hidden)],
        pinned: [...pickIds((entry) => entry.pin), ...kept(before.pinned)],
        labels: { ...keptMap(before.labels), ...pickMap((entry) => entry.label) },
        groupLabels: {
            ...Object.fromEntries(
                Object.entries(before.groupLabels).filter(([id]) => !groupIds.includes(id) && !removing.includes(id))
            ),
            ...Object.fromEntries(groupIds.map((id) => [id, groups[id].label]).filter(([, label]) => label !== ''))
        },
        keys: { ...keptMap(before.keys), ...pickMap((entry) => entry.key) },
        icons: {
            ...Object.fromEntries(Object.entries(before.icons).filter(([id]) => !groupIds.includes(id))),
            // Only a change from the group's usual icon is stored.
            ...Object.fromEntries(
                groupIds
                    .filter((id) => !removing.includes(id) && groups[id].icon !== defaultIconOf(id))
                    .map((id) => [id, groups[id].icon])
            )
        },
        // A form without the shortcuts box (an older page still open) leaves them as they were.
        shortcutsOff: 'shortcuts_on_form' in body ? body.shortcuts !== 'on' : before.shortcutsOff,
        lastCustom: before.lastCustom
    });
    return { values: shownValues, data, errors };
};

/**
 * Adds a group of the person's own to their menu, named as typed, after the others. It starts
 * empty (so it is not in the menu until a page is moved into it on the menu form). With `restore`,
 * brings back a removed built-in group instead.
 * @param {object} body - req.body (`label`, or `restore`: a removed built-in group's id)
 * @param {{current: unknown}} options - The stored choices.
 * @returns {{values: {label: string}, data: ReturnType<typeof normaliseNavPrefs>, errors: Array, id: string|null}}
 */
const addNavGroup = (body = {}, { current }) => {
    const before = normaliseNavPrefs(current);
    const label = readText(body.label);
    const { errors, fail } = collectErrors();
    // Bringing back a removed built-in group (the form no longer offers it to move pages into).
    if (body.restore !== undefined) {
        const restore = readText(body.restore);
        if (!before.removed.includes(restore)) {
            fail('restore', 'validation.choice');
            return { values: { label }, data: before, errors, id: null };
        }
        const data = normaliseNavPrefs({ ...before, removed: before.removed.filter((id) => id !== restore) });
        return { values: { label }, data, errors, id: restore };
    }
    if (
        checkText(fail, 'label', label, { required: true, max: NAV_LIMITS.label }) &&
        before.custom.length >= NAV_LIMITS.customGroups
    )
        fail('label', 'navSettings.tooManyGroups', { max: NAV_LIMITS.customGroups });
    if (errors.length > 0) return { values: { label }, data: before, errors, id: null };

    // The next number after the last one given out (round again after c99), so a page still open
    // from before a group was removed can't rename a newer group that reused its id.
    let number = before.lastCustom;
    do number = (number % MAX_CUSTOM_NUMBER) + 1;
    while (before.custom.includes(`c${number}`));
    const id = `c${number}`;
    const data = normaliseNavPrefs({
        ...before,
        lastCustom: number,
        groups: [...groupOrderOf(before), id],
        custom: [...before.custom, id],
        groupLabels: { ...before.groupLabels, [id]: label }
    });
    return { values: { label }, data, errors, id };
};

/**
 * The stored choices without an uploaded icon (after it is deleted): groups that showed it go back
 * to their usual icon.
 * @param {unknown} current - Stored choices.
 * @param {string} iconId - The deleted icon's id.
 * @returns {ReturnType<typeof normaliseNavPrefs>}
 */
const withoutIcon = (current, iconId) => {
    const before = normaliseNavPrefs(current);
    const gone = String(iconId).toLowerCase();
    return { ...before, icons: Object.fromEntries(Object.entries(before.icons).filter(([, icon]) => icon !== gone)) };
};

/**
 * An uploaded menu icon: a PNG, JPEG, GIF or WebP picture, told by its first bytes (never by its
 * name or the browser's claim), of at most NAV_ICON_MAX_BYTES. SVG is refused: it can carry script.
 * Its name (for alt text and the delete button) is the file name without folders or extension.
 * @param {{buffer: Buffer, originalname: string}|undefined} file - From multer.
 * @returns {{data: {name: string, contentType: string|null, buffer: Buffer|null}, errors: Array}}
 */
const validateNavIconUpload = (file) => {
    const { errors, fail } = collectErrors();
    const type = file ? detectFileType(file.buffer, file.originalname) : null;
    if (!file) fail('icon', 'files.choose');
    else if (file.buffer.length > NAV_ICON_MAX_BYTES) fail('icon', 'navSettings.iconTooBig', { max: NAV_ICON_MAX_KB });
    else if (!type || !NAV_ICON_TYPES.includes(type.contentType)) fail('icon', 'navSettings.iconBadType');
    const base = cleanFileName(file?.originalname)
        .replace(/\.[^.]*$/, '')
        .trim();
    return {
        data: {
            name: (base || 'icon').slice(0, NAV_ICON_NAME_MAX),
            contentType: type?.contentType ?? null,
            buffer: file?.buffer ?? null
        },
        errors
    };
};

/** The answers to "when should my menu changes show?", as sent by Settings > Menu. */
const MENU_LIVE_CHOICES = { now: true, reload: false };

/**
 * When the person's menu changes show on Settings > Menu: `now` (the page redraws after each
 * save) or `reload` (only when a page next loads).
 * @param {object} body - The posted form (`live`).
 * @returns {{values: {live: string}, data: {live: boolean|null}, errors: Array}}
 */
const validateMenuLive = (body) => {
    const { errors, fail } = collectErrors();
    const live = readText(body?.live);
    const known = Object.hasOwn(MENU_LIVE_CHOICES, live);
    if (!known) fail('live', 'navSettings.liveChoose');
    return { values: { live }, data: { live: known ? MENU_LIVE_CHOICES[live] : null }, errors };
};

export {
    NAV_LIMITS,
    validateMenuLive,
    validateNavIconUpload,
    addNavGroup,
    defaultIconOf,
    withoutIcon,
    isRemovable,
    fullLayoutOf,
    formGroupIds,
    groupOrderOf,
    normaliseNavPrefs,
    validateNavPrefs
};
