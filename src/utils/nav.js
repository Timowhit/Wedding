import { NAV_GROUPS } from '../constants.js';
import { normaliseNavPrefs } from '../validators/nav.js';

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
 * @returns {Array<{id: string, key: string, label: string|null, items: Array<{id: string, href: string, key: string, label: string|null, shortcut: string|null}>}>}
 */
const buildNav = ({ prefs, context, currentPath }) => {
    const p = normaliseNavPrefs(prefs);
    const listed = (item) => currentPath === item.href || (NEEDS[item.needs](context) && !p.hidden.includes(item.id));
    const present = (id) => {
        const item = ITEMS.get(id);
        return { id, href: item.href, key: `nav.${id}`, label: p.labels[id] ?? null, shortcut: p.keys[id] ?? null };
    };

    const placed = new Set(Object.values(p.layout).flat());
    const groupOrder = [...p.groups, ...NAV_GROUPS.map((group) => group.id).filter((id) => !p.groups.includes(id))];
    const groups = groupOrder.map((groupId) => ({
        id: groupId,
        key: `nav.group.${groupId}`,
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
        .map(({ ids, ...group }) => ({ ...group, items: ids.map(present) }));
};

/**
 * What decides which pages a person sees, read from a page's view locals (after the wedding
 * middleware has run).
 * @param {object} locals - res.locals
 * @returns {Parameters<typeof navItemsFor>[0]}
 */
const navContext = (locals) => ({
    hasWedding: Boolean(locals.wedding),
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
 * @returns {{groups: Array<{id: string, key: string, items: Array<{id: string, key: string}>}>, values: {items: Object, groups: Object}}}
 */
const navFormRows = ({ prefs, context }) => {
    const p = normaliseNavPrefs(prefs);
    const items = navItemsFor(context);
    const groupIds = NAV_GROUPS.map((group) => group.id).filter((id) => items.some((item) => item.group === id));
    const order = [
        ...p.groups.filter((id) => groupIds.includes(id)),
        ...groupIds.filter((id) => !p.groups.includes(id))
    ];
    const arranged = buildNav({ prefs: { ...p, hidden: [], pinned: [] }, context, currentPath: '' });
    // A page placed in a group the person cannot use any more goes back to its own group.
    const members = new Map(order.map((id) => [id, []]));
    for (const group of arranged) {
        for (const item of group.items) {
            members.get(groupIds.includes(group.id) ? group.id : DEFAULT_GROUP.get(item.id)).push(item.id);
        }
    }
    const values = { items: {}, groups: {} };
    order.forEach((groupId, groupIndex) => {
        values.groups[groupId] = { label: p.groupLabels[groupId] ?? '', order: String(groupIndex + 1) };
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
        groups: order.map((groupId) => ({
            id: groupId,
            key: `nav.group.${groupId}`,
            items: members.get(groupId).map((id) => ({ id, key: `nav.${id}` }))
        })),
        values
    };
};

export { buildNav, navContext, navFormRows, navItemsFor };
