import { NAV_GROUPS } from '../constants.js';
import {
    defaultIconOf,
    formGroupIds,
    fullLayoutOf,
    groupOrderOf,
    isRemovable,
    normaliseNavPrefs
} from '../validators/nav.js';
import { resolveNavIcon } from './nav-icons.js';

/**
 * Who sees each kind of page (NAV_GROUPS `needs`). These only decide what the menu lists: the
 * route guards are what enforce access.
 */
const NEEDS = {
    wedding: (c) => c.hasWedding,
    weddingOrPlanner: (c) => c.hasWedding || c.isPlanner,
    questionnaires: (c) => c.hasWedding && (c.isPlannerWedding || c.isPlanner),
    invoices: (c) => c.canViewInvoices,
    inspiration: (c) => c.hasWedding && c.inspiration,
    planner: (c) => c.isPlanner
};

const PINNED_GROUP = 'pinned';

const DEFAULT_GROUP = new Map(NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, group.id])));
const ITEMS = new Map(NAV_GROUPS.flatMap((group) => group.items.map((item) => [item.id, item])));

/**
 * The pages a person can open, each with its default group, in default order (the rows of the
 * menu settings form).
 * @param {{hasWedding: boolean, isPlanner: boolean, isPlannerWedding: boolean, canViewInvoices: boolean, inspiration: boolean}} context
 * @returns {Array<{id: string, href: string, key: string, group: string}>}
 */
const navItemsFor = (context) =>
    NAV_GROUPS.flatMap((group) =>
        group.items
            .filter((item) => NEEDS[item.needs](context))
            .map((item) => ({ id: item.id, href: item.href, key: `nav.${item.id}`, group: group.id }))
    );

/**
 * The main menu for one page: the default groups and pages, arranged by the person's choices.
 * Pinned pages come first in their own group; hidden pages are left out (unless shown right now);
 * pages the person cannot open are left out whatever the choices say, unless they are on that page.
 * @param {{prefs: unknown, context: Parameters<typeof navItemsFor>[0], currentPath: string}} options
 * Each group carries its icon (resolveNavIcon): the person's choice or the group's usual one.
 * @returns {Array<{id: string, key: string|null, label: string|null, icon: ReturnType<typeof resolveNavIcon>, items: Array<{id: string, href: string, key: string, label: string|null, shortcut: string|null}>}>}
 */
const buildNav = ({ prefs, context, currentPath }) => {
    const p = normaliseNavPrefs(prefs);
    const listed = (item) => currentPath === item.href || (NEEDS[item.needs](context) && !p.hidden.includes(item.id));
    const present = (id) => {
        const item = ITEMS.get(id);
        return { id, href: item.href, key: `nav.${id}`, label: p.labels[id] ?? null, shortcut: p.keys[id] ?? null };
    };

    const placed = new Set(Object.values(p.layout).flat());
    const groups = groupOrderOf(p).map((groupId) => ({
        id: groupId,
        // A group of the person's own has only the name they gave it.
        key: p.custom.includes(groupId) ? null : `nav.group.${groupId}`,
        label: p.groupLabels[groupId] ?? null,
        ids: [
            ...(p.layout[groupId] ?? []),
            ...[...DEFAULT_GROUP].filter(([id, home]) => home === groupId && !placed.has(id)).map(([id]) => id)
        ].filter((id) => listed(ITEMS.get(id)))
    }));

    const pinned = groups.flatMap((group) => group.ids.filter((id) => p.pinned.includes(id)));
    const withPinned = [
        { id: PINNED_GROUP, key: `nav.group.${PINNED_GROUP}`, label: null, ids: pinned },
        ...groups.map((group) => ({ ...group, ids: group.ids.filter((id) => !pinned.includes(id)) }))
    ];
    return withPinned
        .filter((group) => group.ids.length > 0)
        .map(({ ids, ...group }) => ({
            ...group,
            icon: resolveNavIcon(p.icons[group.id], defaultIconOf(group.id)),
            items: ids.map(present)
        }));
};

/**
 * What decides which pages a person sees, read from a page's view locals (after the wedding
 * middleware has run).
 * @param {object} locals - res.locals
 * @returns {Parameters<typeof navItemsFor>[0]}
 */
const navContext = (locals) => ({
    // A vendor's menu in this wedding is fixed, so none of its wedding pages are theirs to arrange.
    hasWedding: Boolean(locals.wedding) && locals.isVendor !== true,
    isPlanner: Boolean(locals.user?.isPlanner),
    isPlannerWedding: locals.isPlannerWedding === true,
    canViewInvoices: locals.canViewInvoices === true,
    inspiration: locals.features?.inspiration === true
});

/**
 * The menu settings form as it stands: groups in the person's order (each group the person can use,
 * even an empty one, so pages can be moved into it), the pages in each, hidden and pinned ones
 * included, and the form's values in the shape validateNavPrefs returns them.
 * @param {{prefs: unknown, context: Parameters<typeof navItemsFor>[0]}} options
 * @returns {{groups: Array<{id: string, key: string|null, label: string|null, custom: boolean, removable: boolean, items: Array<{id: string, key: string}>}>, values: {items: Object, groups: Object}}}
 */
const navFormRows = ({ prefs, context }) => {
    const p = normaliseNavPrefs(prefs);
    const items = navItemsFor(context);
    // Every group holding one of the person's pages is on the form (formGroupIds), so each row
    // shows the group the page is really in, and saving keeps it there.
    const order = formGroupIds(p, items);
    const full = fullLayoutOf(p);
    const formIds = new Set(items.map((item) => item.id));
    const arranged = buildNav({ prefs: { ...p, hidden: [], pinned: [] }, context, currentPath: '' });
    const members = new Map(order.map((id) => [id, []]));
    for (const group of arranged) members.get(group.id)?.push(...group.items.map((item) => item.id));
    const values = { shortcuts: !p.shortcutsOff, items: {}, groups: {} };
    order.forEach((groupId, groupIndex) => {
        values.groups[groupId] = {
            label: p.groupLabels[groupId] ?? '',
            order: String(groupIndex + 1),
            icon: p.icons[groupId] ?? defaultIconOf(groupId)
        };
        members.get(groupId).forEach((id, index) => {
            values.items[id] = {
                label: p.labels[id] ?? '',
                group: groupId,
                order: String(index + 1),
                show: !p.hidden.includes(id),
                pin: p.pinned.includes(id),
                key: p.keys[id] ?? ''
            };
        });
    });
    return {
        // Removed built-in groups, which the add form can bring back.
        removed: items.length > 0 ? p.removed : [],
        groups: order.map((groupId) => {
            const custom = p.custom.includes(groupId);
            return {
                id: groupId,
                key: custom ? null : `nav.group.${groupId}`,
                // Its own name for a group of the person's own (built-in groups show their usual name).
                label: custom ? p.groupLabels[groupId] : null,
                custom,
                // It can go in the same save that moves the person's pages out of it (see isRemovable):
                // only pages they cannot arrange here would keep it.
                removable: isRemovable(
                    groupId,
                    full[groupId].filter((id) => !formIds.has(id)),
                    formIds,
                    p
                ),
                items: members.get(groupId).map((id) => ({ id, key: `nav.${id}` }))
            };
        }),
        values
    };
};

// A default shortcut is one letter then one digit, so a group's first nine pages get one.
const MAX_DEFAULT_SHORTCUTS = 9;

/** The first letter or digit of `name` (accents dropped) that no earlier group took, or null. */
const groupLetter = (name, used) => {
    const plain = String(name ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
    return [...plain].find((character) => /^[a-z0-9]$/.test(character) && !used.has(character)) ?? null;
};

/**
 * Every page's default shortcut: the first letter of its group's name as the person sees it
 * (their language, or the name they gave it), then its place in that group, such as "p1". A group
 * whose first letter an earlier group took uses the next letter of its name ("Planner" after
 * "Planning" is "l"). Places count the pages as arranged on Settings > Menu, hidden ones included,
 * and pinning a page does not move it, so its shortcut stays put.
 * @param {{prefs: unknown, context: Parameters<typeof navItemsFor>[0], groupName: (group: {id: string, key: string|null, label: string|null}) => string}} options
 * @returns {Object<string, string>} Shortcut by page id.
 */
const defaultShortcuts = ({ prefs, context, groupName }) => {
    const p = normaliseNavPrefs(prefs);
    const arranged = buildNav({ prefs: { ...p, hidden: [], pinned: [] }, context, currentPath: '' });
    const used = new Set();
    const defaults = {};
    for (const group of arranged) {
        const letter = groupLetter(groupName(group), used);
        if (letter === null) continue;
        used.add(letter);
        group.items.slice(0, MAX_DEFAULT_SHORTCUTS).forEach((item, index) => {
            defaults[item.id] = `${letter}${index + 1}`;
        });
    }
    return defaults;
};

/**
 * The person's menu shortcuts: the address of each page by its two keys. A page's own shortcut
 * (Settings > Menu) wins over its default, and over another page's default that uses the same
 * keys. A page hidden from the menu keeps its shortcut; pages the person cannot open are left out,
 * whatever the stored choices say. None at all once the person turned shortcuts off.
 * @param {{prefs: unknown, context: Parameters<typeof navItemsFor>[0], groupName: (group: {id: string, key: string|null, label: string|null}) => string}} options
 * @returns {Object<string, string>}
 */
const navShortcuts = ({ prefs, context, groupName }) => {
    const p = normaliseNavPrefs(prefs);
    if (p.shortcutsOff) return {};
    const items = navItemsFor(context);
    const own = Object.fromEntries(items.filter((item) => p.keys[item.id]).map((item) => [p.keys[item.id], item.href]));
    const defaults = defaultShortcuts({ prefs: p, context, groupName });
    const fromDefaults = items
        .filter((item) => !p.keys[item.id] && defaults[item.id] && !own[defaults[item.id]])
        .map((item) => [defaults[item.id], item.href]);
    return { ...Object.fromEntries(fromDefaults), ...own };
};

export { buildNav, defaultShortcuts, navContext, navFormRows, navItemsFor, navShortcuts };
