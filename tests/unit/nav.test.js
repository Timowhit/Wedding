import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { translate } from '../../src/i18n/index.js';
import { buildNav, defaultShortcuts, navContext, navFormRows, navItemsFor, navShortcuts } from '../../src/utils/nav.js';
import {
    NAV_LIMITS,
    addNavGroup,
    normaliseNavPrefs,
    validateMenuLive,
    validateNavIconUpload,
    validateNavPrefs,
    withoutIcon
} from '../../src/validators/nav.js';
import { DEFAULT_NAV_ICONS, NAV_ICONS, NAV_ICON_NAMES, resolveNavIcon } from '../../src/utils/nav-icons.js';
import { NAV_GROUPS, NAV_ICON_MAX_BYTES } from '../../src/constants.js';

const couple = {
    hasWedding: true,
    isPlanner: false,
    isPlannerWedding: false,
    canViewInvoices: false,
    inspiration: false
};
const planner = { hasWedding: true, isPlanner: true, isPlannerWedding: true, canViewInvoices: true, inspiration: true };
const ids = (group) => group.items.map((item) => item.id);

/** A group's name as a person reading `language` sees it: their own name, or the translated one. */
const namesIn = (language) => (group) => group.label ?? translate(language, group.key);
const english = namesIn('en');

describe("menu shortcuts: a default for every page, the person's own keys first", () => {
    it("gives each page its group's first letter and its place in the group", () => {
        const defaults = defaultShortcuts({ prefs: {}, context: couple, groupName: english });
        assert.equal(defaults.dashboard, 'p1', 'Planning');
        assert.equal(defaults.calendar, 'p2');
        assert.equal(defaults.files, 'p6', 'Files sits in Planning (REQ-093)');
        assert.equal(defaults.fields, 'p8');
        assert.equal(defaults.budget, 'm1', 'Money');
        assert.equal(defaults.vendors, 'm2');
        assert.equal(defaults.guests, 'g1', 'Guests & venue');
        assert.equal(defaults.schedule, 'e1', 'Event day');
        assert.equal(defaults.layout, 'e2');
        assert.equal(defaults.website, 's1', 'Style (REQ-093)');
        assert.equal(defaults.music, 's3');
    });

    it('a group whose first letter is taken uses the next letter of its name', () => {
        const defaults = defaultShortcuts({ prefs: {}, context: planner, groupName: english });
        assert.equal(defaults.dashboard, 'p1', 'Planning comes first and keeps P');
        assert.equal(defaults.allWeddings, 'l1', 'Planner: P is taken, so L');
        assert.equal(defaults.business, 'l2');
    });

    it('follows the language and the names and order the person chose; pinning moves nothing', () => {
        const spanish = defaultShortcuts({ prefs: {}, context: couple, groupName: namesIn('es') });
        assert.equal(spanish.budget, `${translate('es', 'nav.group.money').charAt(0).toLowerCase()}1`);
        const prefs = {
            groupLabels: { money: 'Éxpenses' },
            layout: { money: ['vendors', 'budget'] },
            pinned: ['vendors'],
            hidden: ['budget']
        };
        const defaults = defaultShortcuts({ prefs, context: couple, groupName: english });
        assert.equal(defaults.vendors, 'e1', 'accents dropped; pinned, it keeps its place');
        assert.equal(defaults.budget, 'e2', 'hidden pages keep a place');
        assert.equal(defaults.schedule, 'v1', 'Event day: E is taken, so the next letter');
    });

    it('only the first nine pages of a group get a default', () => {
        const prefs = {
            layout: { planning: ['budget', 'vendors', 'guests', 'seating', 'gifts', 'layout', 'hotels'] }
        };
        const defaults = defaultShortcuts({ prefs, context: couple, groupName: english });
        assert.equal(defaults.hotels, 'p7');
        assert.equal(defaults.dashboard, 'p8');
        assert.equal(defaults.calendar, 'p9');
        assert.equal(defaults.checklist, undefined);
    });

    it("the person's own keys win, also over another page's default", () => {
        const prefs = { keys: { guests: 'l', budget: 'p1' } };
        const shortcuts = navShortcuts({ prefs, context: couple, groupName: english });
        assert.equal(shortcuts.gl, '/guests', 'a key saved before is "g" then that key');
        assert.equal(shortcuts.p1, '/budget');
        assert.ok(!Object.values(shortcuts).includes('/'), 'the dashboard loses P1');
        assert.equal(Object.values(shortcuts).filter((href) => href === '/budget').length, 1, 'M1 goes');
        assert.equal(shortcuts.g1, undefined, 'the guests page answers to its own keys only');
        assert.equal(shortcuts.m2, '/vendors');
    });

    it('keeps the shortcut of a page hidden from the menu', () => {
        const prefs = { keys: { vendors: 'v' }, hidden: ['vendors'] };
        const shortcuts = navShortcuts({ prefs, context: couple, groupName: english });
        assert.equal(shortcuts.gv, '/vendors');
        assert.equal(
            buildNav({ prefs, context: couple, currentPath: '/' }).some((group) => ids(group).includes('vendors')),
            false,
            'the page itself stays off the menu'
        );
    });

    it('leaves out pages the person cannot open, and stored keys that are not usable', () => {
        const prefs = { keys: { leads: 'xl', budget: 'xb', checklist: '!!' } };
        const forCouple = navShortcuts({ prefs, context: couple, groupName: english });
        assert.equal(forCouple.xl, undefined);
        assert.equal(forCouple.xb, '/budget');
        assert.equal(forCouple.p3, '/checklist', 'an unusable key leaves the default');
        assert.equal(navShortcuts({ prefs, context: planner, groupName: english }).xl, '/leads');
    });

    it('none at all once the person turned shortcuts off', () => {
        const prefs = { keys: { budget: 'xb' }, shortcutsOff: true };
        assert.deepEqual(navShortcuts({ prefs, context: couple, groupName: english }), {});
    });
});

describe("the menu: built from the defaults and the person's choices", () => {
    it('without choices it lists the default groups and pages the person can open', () => {
        const nav = buildNav({ prefs: {}, context: couple, currentPath: '/budget' });
        assert.deepEqual(
            nav.map((group) => group.id),
            ['planning', 'money', 'guests', 'style', 'day']
        );
        assert.deepEqual(ids(nav[1]), ['budget', 'vendors']);
        assert.equal(nav[0].items[0].href, '/');
        assert.equal(nav[0].items[0].key, 'nav.dashboard');
        assert.equal(nav[0].items[0].label, null);
        assert.ok(nav.every((group) => group.items.every((item) => item.shortcut === null)));

        const plannerNav = buildNav({ prefs: {}, context: planner, currentPath: '/' });
        assert.deepEqual(ids(plannerNav.find((group) => group.id === 'money')), ['budget', 'vendors', 'invoices']);
        assert.ok(plannerNav.some((group) => group.id === 'planner'));
    });

    it('the Style group (REQ-093) does not move pages a person already placed', () => {
        // Choices saved before Style existed: every page placed, Files and Website in Event day.
        const saved = {
            layout: {
                planning: ['dashboard', 'calendar', 'checklist', 'appointments', 'decisions', 'activity', 'fields'],
                money: ['budget', 'vendors'],
                guests: ['guests', 'seating', 'gifts', 'layout', 'hotels'],
                day: ['schedule', 'website', 'files', 'colors', 'music']
            }
        };
        const nav = buildNav({ prefs: saved, context: couple, currentPath: '/' });
        assert.deepEqual(
            nav.map((group) => group.id),
            ['planning', 'money', 'guests', 'day'],
            'Style stays empty, so it is not shown'
        );
        assert.deepEqual(ids(nav[3]), ['schedule', 'website', 'files', 'colors', 'music']);
        assert.ok(ids(nav[2]).includes('layout'));

        const fresh = buildNav({ prefs: {}, context: couple, currentPath: '/' });
        assert.deepEqual(ids(fresh.find((group) => group.id === 'style')), ['website', 'colors', 'music']);
        assert.deepEqual(ids(fresh.find((group) => group.id === 'day')), ['schedule', 'layout']);
        assert.ok(ids(fresh[0]).includes('files'));
    });

    it('hidden pages are left out, except the page being shown, and an empty group goes', () => {
        const prefs = { hidden: ['budget', 'vendors', 'gifts'] };
        const nav = buildNav({ prefs, context: couple, currentPath: '/gifts' });
        assert.equal(
            nav.find((group) => group.id === 'money'),
            undefined
        );
        assert.ok(ids(nav.find((group) => group.id === 'guests')).includes('gifts'));
    });

    it('pages can be moved between groups and reordered, groups reordered and renamed, pages renamed', () => {
        const prefs = {
            groups: ['money', 'planning'],
            layout: { money: ['vendors', 'checklist', 'budget'] },
            labels: { checklist: 'To do' },
            groupLabels: { money: 'Spending' },
            keys: { budget: 'b' }
        };
        const nav = buildNav({ prefs, context: couple, currentPath: '/' });
        assert.deepEqual(
            nav.map((group) => group.id),
            ['money', 'planning', 'guests', 'style', 'day']
        );
        assert.deepEqual(ids(nav[0]), ['vendors', 'checklist', 'budget']);
        assert.equal(nav[0].label, 'Spending');
        assert.equal(nav[0].items[1].label, 'To do');
        assert.equal(nav[0].items[2].shortcut, 'gb', 'a key saved as one letter is "g" then it');
        assert.ok(!ids(nav[1]).includes('checklist'));
    });

    it('pinned pages come first in their own group, once', () => {
        const nav = buildNav({ prefs: { pinned: ['guests', 'budget'] }, context: couple, currentPath: '/' });
        assert.equal(nav[0].id, 'pinned');
        assert.equal(nav[0].key, 'nav.group.pinned');
        assert.deepEqual(ids(nav[0]), ['budget', 'guests']);
        assert.ok(nav.slice(1).every((group) => !ids(group).includes('budget') && !ids(group).includes('guests')));
    });

    it('a page the person cannot open stays out whatever the choices say', () => {
        const nav = buildNav({
            prefs: { pinned: ['invoices', 'leads'], layout: { planning: ['leads'] } },
            context: couple,
            currentPath: '/'
        });
        assert.ok(nav.every((group) => !ids(group).includes('invoices') && !ids(group).includes('leads')));
    });

    it("navItemsFor lists what the person can open with each page's default group", () => {
        const items = navItemsFor(couple);
        assert.ok(items.some((item) => item.id === 'checklist' && item.group === 'planning'));
        assert.ok(!items.some((item) => item.id === 'leads'));
    });
});

describe('stored menu choices are cleaned before use', () => {
    it('drops unknown pages and groups, bad shortcuts, repeats and long names', () => {
        const clean = normaliseNavPrefs({
            groups: ['money', 'nope', 'money'],
            layout: { money: ['budget', 'ghost', 'budget'], ghost: ['checklist'], planning: ['budget'] },
            hidden: ['budget', 'ghost', 7],
            pinned: ['vendors', 'vendors'],
            labels: { budget: 'x'.repeat(NAV_LIMITS.label + 5), ghost: 'Ghost', vendors: '' },
            groupLabels: { money: 'Spending', nope: 'No' },
            keys: { budget: 'b', vendors: 'B', checklist: '!!', guests: 'b', seating: 'AB', gifts: 'abc' }
        });
        assert.deepEqual(clean.groups, ['money']);
        assert.deepEqual(clean.layout, { money: ['budget'] });
        assert.deepEqual(clean.hidden, ['budget']);
        assert.deepEqual(clean.pinned, ['vendors']);
        assert.deepEqual(clean.labels, {});
        assert.deepEqual(clean.groupLabels, { money: 'Spending' });
        assert.deepEqual(clean.keys, { budget: 'gb', seating: 'ab' }, 'one key saved before is "g" then that key');
    });

    it('anything that is not an object becomes no choices', () => {
        for (const raw of [null, undefined, 'x', 3, []]) {
            assert.deepEqual(normaliseNavPrefs(raw), {
                groups: [],
                custom: [],
                removed: [],
                layout: {},
                hidden: [],
                pinned: [],
                labels: {},
                groupLabels: {},
                keys: {},
                icons: {},
                shortcutsOff: false,
                lastCustom: 0
            });
        }
    });
});

describe('the menu settings form', () => {
    const items = navItemsFor(couple).filter((item) => ['budget', 'vendors', 'checklist'].includes(item.id));
    const form = (fields) => ({
        group_order_planning: '1',
        group_order_money: '2',
        label_budget: '',
        group_budget: 'money',
        order_budget: '1',
        show_budget: 'on',
        label_vendors: '',
        group_vendors: 'money',
        order_vendors: '2',
        show_vendors: 'on',
        label_checklist: '',
        group_checklist: 'planning',
        order_checklist: '1',
        show_checklist: 'on',
        shortcuts_on_form: '1',
        ...fields
    });

    it('turns the form into stored choices', () => {
        const { data, errors } = validateNavPrefs(
            form({
                group_order_money: '0',
                group_label_money: ' Spending ',
                group_checklist: 'money',
                order_checklist: '1',
                order_budget: '3',
                label_checklist: 'To do',
                show_vendors: undefined,
                pin_budget: 'on',
                key_checklist: 'T'
            }),
            { items, current: {} }
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data.groups.slice(0, 2), ['money', 'planning']);
        assert.deepEqual(
            data.layout.money,
            ['checklist', 'vendors', 'invoices', 'budget'],
            'invoices, not on the form, keeps its place'
        );
        assert.deepEqual(data.hidden, ['vendors']);
        assert.deepEqual(data.pinned, ['budget']);
        assert.deepEqual(data.labels, { checklist: 'To do' });
        assert.deepEqual(data.groupLabels, { money: 'Spending' });
        assert.deepEqual(data.keys, { checklist: 'gt' });
        assert.equal(data.shortcutsOff, true, 'the shortcuts box was not ticked');
    });

    it('keeps the choices for pages that were not on the form', () => {
        const current = {
            hidden: ['guests'],
            labels: { guests: 'People' },
            keys: { guests: 'g' },
            layout: { day: ['guests'] }
        };
        const { data, errors } = validateNavPrefs(form({}), { items, current });
        assert.deepEqual(errors, []);
        assert.deepEqual(data.hidden, ['guests']);
        assert.deepEqual(data.labels, { guests: 'People' });
        assert.equal(data.layout.day[0], 'guests');
        assert.equal(data.keys.guests, 'gg', 'a "g" saved before is "g" then "g"');
    });

    it('refuses a shared or unusable shortcut, a long name, an unknown group and a bad position', () => {
        const { errors, values } = validateNavPrefs(
            form({
                key_budget: 'x',
                key_vendors: 'X',
                key_checklist: 'g!',
                label_budget: 'x'.repeat(NAV_LIMITS.label + 1),
                group_vendors: 'nowhere',
                order_checklist: 'first',
                group_label_money: 'y'.repeat(NAV_LIMITS.label + 1)
            }),
            { items, current: {} }
        );
        const fields = errors.map((error) => `${error.field}:${error.key}`).sort();
        assert.deepEqual(fields, [
            'group_label_money:validation.tooLong',
            'group_vendors:validation.choice',
            'key_checklist:navSettings.badKey',
            'key_vendors:navSettings.keyTaken',
            'label_budget:validation.tooLong',
            'order_checklist:navSettings.badOrder'
        ]);
        assert.equal(values.items.budget.key, 'x');
        assert.equal(values.groups.money.label, 'y'.repeat(NAV_LIMITS.label + 1));
    });

    it('names the page that already has a shortcut, even one not on the form, and refuses hidden and pinned (CLD-038)', () => {
        const kept = validateNavPrefs(form({ key_budget: 'zz' }), {
            items: items.filter((item) => item.id !== 'guests'),
            current: { keys: { guests: 'zz' } }
        });
        const taken = kept.errors.find((error) => error.field === 'key_budget');
        assert.equal(taken?.key, 'navSettings.keyTaken');
        assert.equal(taken.vars.pageId, 'guests');

        const { errors } = validateNavPrefs(form({ show_budget: undefined, pin_budget: 'on' }), { items, current: {} });
        assert.deepEqual(
            errors.map((error) => `${error.field}:${error.key}`),
            ['pin_budget:navSettings.hiddenPinned']
        );
    });

    it('takes two keys however they are typed, or one key as "g" then it', () => {
        for (const [typed, stored] of [
            ['GB', 'gb'],
            ['g b', 'gb'],
            ['g+b', 'gb'],
            ['p1', 'p1'],
            ['B', 'gb'],
            ['7', 'g7']
        ]) {
            const { data, errors } = validateNavPrefs(form({ key_budget: typed, shortcuts: 'on' }), {
                items,
                current: {}
            });
            assert.deepEqual(errors, [], typed);
            assert.equal(data.keys.budget, stored, typed);
            assert.equal(data.shortcutsOff, false);
        }
        for (const typed of ['abc', 'g-', 'é1', '++']) {
            const { errors } = validateNavPrefs(form({ key_budget: typed }), { items, current: {} });
            assert.deepEqual(
                errors.map((error) => error.key),
                ['navSettings.badKey'],
                typed
            );
        }
    });
});

describe('the menu form keeps what is not on it in place (review fixes)', () => {
    const plannerNoWedding = { ...planner, hasWedding: false, isPlannerWedding: false, canViewInvoices: false };
    /** The form exactly as navFormRows fills it, flattened into fields. */
    const untouchedForm = (prefs, context) => {
        const form = navFormRows({ prefs, context });
        const fields = {};
        for (const [id, v] of Object.entries(form.values.items)) {
            Object.assign(fields, {
                [`label_${id}`]: v.label,
                [`group_${id}`]: v.group,
                [`order_${id}`]: v.order,
                [`key_${id}`]: v.key
            });
            if (v.show) fields[`show_${id}`] = 'on';
            if (v.pin) fields[`pin_${id}`] = 'on';
        }
        for (const [id, v] of Object.entries(form.values.groups)) {
            Object.assign(fields, { [`group_label_${id}`]: v.label, [`group_order_${id}`]: v.order });
        }
        return fields;
    };
    const arrangement = (prefs, context) =>
        buildNav({ prefs, context, currentPath: '' }).map((group) => `${group.id}:${ids(group).join(',')}`);

    it('saving the untouched form without a wedding changes nothing in a wedding', () => {
        const items = navItemsFor(plannerNoWedding);
        const { data, errors } = validateNavPrefs(untouchedForm({}, plannerNoWedding), { items, current: {} });
        assert.deepEqual(errors, []);
        assert.deepEqual(arrangement(data, planner), arrangement({}, planner));
    });

    it('a page off the form keeps its place in its group when the rest is saved', () => {
        const current = { layout: { money: ['invoices', 'budget', 'vendors'] } };
        const items = navItemsFor(couple);
        const { data, errors } = validateNavPrefs(untouchedForm(current, couple), { items, current });
        assert.deepEqual(errors, []);
        assert.deepEqual(data.layout.money, ['invoices', 'budget', 'vendors']);
    });

    it('a page moved into a group not otherwise on the form is shown, and saved, where it is', () => {
        const current = { layout: { money: ['calendar'] } };
        const form = navFormRows({ prefs: current, context: plannerNoWedding });
        assert.equal(form.values.items.calendar.group, 'money');
        assert.ok(form.groups.some((group) => group.id === 'money'));
        const { data, errors } = validateNavPrefs(untouchedForm(current, plannerNoWedding), {
            items: navItemsFor(plannerNoWedding),
            current
        });
        assert.deepEqual(errors, []);
        assert.deepEqual(arrangement(data, planner), arrangement(current, planner));
    });

    it('in a wedding where the person is a vendor, only their own pages are offered', () => {
        const context = navContext({ wedding: { id: 'w' }, isVendor: true, user: { isPlanner: false }, features: {} });
        assert.equal(context.hasWedding, false);
        assert.deepEqual(navItemsFor(context), []);
    });
});

describe('menu groups of your own, and removing empty groups', () => {
    const groupIds = (nav) => nav.map((group) => group.id);

    it('a new group gets the next id, the name typed, and the last place', () => {
        const first = addNavGroup({ label: ' Suppliers ' }, { current: {} });
        assert.deepEqual(first.errors, []);
        assert.deepEqual(first.data.custom, ['c1']);
        assert.equal(first.data.groupLabels.c1, 'Suppliers');
        assert.equal(first.data.groups.at(-1), 'c1');
        const second = addNavGroup({ label: 'Day of' }, { current: first.data });
        assert.deepEqual(second.data.custom, ['c1', 'c2']);
        assert.equal(second.id, 'c2');
    });

    it('a new group needs a short name, and there is a limit on how many', () => {
        assert.deepEqual(
            addNavGroup({ label: '  ' }, { current: {} }).errors.map((error) => error.key),
            ['validation.required']
        );
        assert.deepEqual(
            addNavGroup({ label: 'x'.repeat(NAV_LIMITS.label + 1) }, { current: {} }).errors.map((e) => e.key),
            ['validation.tooLong']
        );
        const custom = Array.from({ length: NAV_LIMITS.customGroups }, (_, index) => `c${index + 1}`);
        const full = { custom, groupLabels: Object.fromEntries(custom.map((id) => [id, id])) };
        assert.deepEqual(
            addNavGroup({ label: 'One more' }, { current: full }).errors.map((error) => error.key),
            ['navSettings.tooManyGroups']
        );
    });

    it('pages moved into a group of your own show under its name; an empty one is not in the menu', () => {
        const prefs = {
            custom: ['c1', 'c2'],
            groupLabels: { c1: 'Suppliers', c2: 'Later' },
            groups: ['c1'],
            layout: { c1: ['vendors', 'budget'] }
        };
        const nav = buildNav({ prefs, context: couple, currentPath: '/' });
        assert.equal(nav[0].id, 'c1');
        assert.equal(nav[0].label, 'Suppliers');
        assert.deepEqual(ids(nav[0]), ['vendors', 'budget']);
        assert.ok(!groupIds(nav).includes('c2'), 'empty');
        assert.ok(!groupIds(nav).includes('money'), 'its pages moved out');
    });

    it('stored groups of your own without a name, or with a made-up id, are dropped with their pages going home', () => {
        const p = normaliseNavPrefs({
            custom: ['c1', 'c2', 'x9', 'c1', 'c0'],
            groupLabels: { c1: 'Mine' },
            layout: { c2: ['budget'], x9: ['vendors'] }
        });
        assert.deepEqual(p.custom, ['c1']);
        assert.deepEqual(p.layout, {});
    });

    it('the form lists every group of your own, even empty, and says which groups can be removed', () => {
        const prefs = { custom: ['c1'], groupLabels: { c1: 'Suppliers' }, layout: { planning: ['budget', 'vendors'] } };
        const form = navFormRows({ prefs, context: couple });
        const byId = Object.fromEntries(form.groups.map((group) => [group.id, group]));
        assert.equal(byId.c1.label, 'Suppliers');
        assert.equal(byId.c1.custom, true);
        assert.equal(byId.c1.removable, true);
        assert.equal(byId.money.removable, true, 'its pages are all elsewhere');
        // Its pages can be moved out in the same save, so the choice is offered (the save checks).
        assert.equal(byId.planning.removable, true);
        assert.equal(form.values.groups.c1.label, 'Suppliers');
        // A group of one's own holding a page the person can't arrange here can't go: it would be lost.
        const holding = navFormRows({
            prefs: { custom: ['c1'], groupLabels: { c1: 'Suppliers' }, layout: { c1: ['leads'] } },
            context: couple
        });
        assert.equal(holding.groups.find((group) => group.id === 'c1').removable, false);
    });

    it("a new group of one's own never takes the id of one removed before, until the numbers run out", () => {
        const first = addNavGroup({ label: 'A' }, { current: {} });
        assert.equal(first.id, 'c1');
        const removed = { ...first.data, custom: [], groupLabels: {} };
        assert.equal(normaliseNavPrefs(removed).lastCustom, 1);
        assert.equal(addNavGroup({ label: 'B' }, { current: removed }).id, 'c2');
        // After c99 it goes round to the lowest free number.
        const full = addNavGroup(
            { label: 'C' },
            { current: { lastCustom: 99, custom: ['c1'], groupLabels: { c1: 'A' } } }
        );
        assert.equal(full.id, 'c2');
        // Stored before the counter existed: it starts after the highest group there is.
        assert.equal(addNavGroup({ label: 'D' }, { current: { custom: ['c3'], groupLabels: { c3: 'X' } } }).id, 'c4');
        assert.equal(normaliseNavPrefs({ lastCustom: 'x' }).lastCustom, 0);
        assert.equal(normaliseNavPrefs({ lastCustom: 500 }).lastCustom, 0);
    });

    const items = navItemsFor(couple);
    const formFor = (prefs) => {
        const form = navFormRows({ prefs, context: couple });
        const fields = {};
        for (const [id, v] of Object.entries(form.values.items)) {
            Object.assign(fields, { [`label_${id}`]: v.label, [`group_${id}`]: v.group, [`order_${id}`]: v.order });
            fields[`show_${id}`] = 'on';
        }
        for (const [id, v] of Object.entries(form.values.groups)) {
            Object.assign(fields, { [`group_label_${id}`]: v.label, [`group_order_${id}`]: v.order });
        }
        return fields;
    };
    const mine = {
        custom: ['c1'],
        groupLabels: { c1: 'Suppliers' },
        groups: ['planning', 'money', 'guests', 'day', 'c1']
    };

    it('pages can be moved into a group of your own, and it can be renamed but not left nameless', () => {
        const { data, errors } = validateNavPrefs(
            { ...formFor(mine), group_vendors: 'c1', group_label_c1: 'Vendors & co' },
            { items, current: mine }
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data.layout.c1, ['vendors']);
        assert.equal(data.groupLabels.c1, 'Vendors & co');
        const nameless = validateNavPrefs({ ...formFor(mine), group_label_c1: ' ' }, { items, current: mine });
        assert.deepEqual(
            nameless.errors.map((error) => `${error.field}:${error.key}`),
            ['group_label_c1:validation.required']
        );
    });

    it('an empty group can be removed, a built-in one too once its pages are elsewhere, even in the same save', () => {
        const { data, errors } = validateNavPrefs(
            {
                ...formFor(mine),
                group_budget: 'planning',
                group_vendors: 'planning',
                remove_group_money: 'on',
                remove_group_c1: 'on'
            },
            { items, current: mine }
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data.custom, []);
        assert.equal(data.groupLabels.c1, undefined);
        assert.deepEqual(data.removed, ['money']);
        const form = navFormRows({ prefs: data, context: couple });
        assert.ok(!form.groups.some((group) => ['money', 'c1'].includes(group.id)));
    });

    it('a group with pages in it cannot be removed', () => {
        const { errors } = validateNavPrefs(
            { ...formFor(mine), group_vendors: 'c1', remove_group_c1: 'on', remove_group_money: 'on' },
            { items, current: mine }
        );
        assert.deepEqual(errors.map((error) => `${error.field}:${error.key}`).sort(), [
            'remove_group_c1:navSettings.groupNotEmpty',
            'remove_group_money:navSettings.groupNotEmpty'
        ]);
    });

    it('a removed group stays off the form, but comes back where a page the person can open is in it', () => {
        const prefs = { removed: ['money', 'guests'], layout: { planning: ['budget', 'vendors'] } };
        const form = navFormRows({ prefs, context: couple });
        assert.ok(
            !form.groups.some((group) => group.id === 'money'),
            'only invoices is left, which a couple cannot open'
        );
        assert.ok(
            form.groups.some((group) => group.id === 'guests'),
            'its pages are still in it'
        );
        const later = buildNav({ prefs, context: { ...couple, canViewInvoices: true }, currentPath: '/' });
        assert.deepEqual(ids(later.find((group) => group.id === 'money')), ['invoices']);
    });

    it('adding a group to a menu whose built-in group was removed keeps that group removed', () => {
        const current = { removed: ['money'], layout: { planning: ['budget', 'vendors'] } };
        const { data } = addNavGroup({ label: 'New' }, { current });
        assert.deepEqual(data.removed, ['money']);
    });
});

describe('menu groups (review fixes)', () => {
    const plannerNoWedding = { ...planner, hasWedding: false, isPlannerWedding: false, canViewInvoices: false };
    const dayOf = { custom: ['c1'], groupLabels: { c1: 'Day-of' }, layout: { c1: ['schedule', 'files'] } };

    it('a group of your own holding pages you cannot open right now is not offered for removal, nor removed', () => {
        const form = navFormRows({ prefs: dayOf, context: plannerNoWedding });
        const c1 = form.groups.find((group) => group.id === 'c1');
        assert.equal(c1.removable, false);
        const fields = { group_label_c1: 'Day-of', group_order_c1: '9', remove_group_c1: 'on' };
        for (const [id, v] of Object.entries(form.values.items)) {
            Object.assign(fields, { [`group_${id}`]: v.group, [`order_${id}`]: v.order, [`show_${id}`]: 'on' });
        }
        for (const [id, v] of Object.entries(form.values.groups)) {
            fields[`group_order_${id}`] = v.order;
            fields[`group_label_${id}`] = v.label;
        }
        const { errors } = validateNavPrefs(fields, { items: navItemsFor(plannerNoWedding), current: dayOf });
        assert.deepEqual(
            errors.map((error) => error.key),
            ['navSettings.groupNotEmpty']
        );
    });

    it('with no pages to arrange (a vendor in this wedding) groups of your own are not offered either', () => {
        const vendor = navContext({ wedding: { id: 'w' }, isVendor: true, user: { isPlanner: false }, features: {} });
        assert.deepEqual(navFormRows({ prefs: dayOf, context: vendor }).groups, []);
    });

    it('a removed built-in group can be brought back without resetting the menu', () => {
        const current = {
            removed: ['money'],
            layout: { planning: ['budget', 'vendors'] },
            labels: { budget: 'Spend' }
        };
        const { data, errors } = addNavGroup({ restore: 'money' }, { current });
        assert.deepEqual(errors, []);
        assert.deepEqual(data.removed, []);
        assert.equal(data.labels.budget, 'Spend', 'other choices kept');
        assert.ok(navFormRows({ prefs: data, context: couple }).groups.some((group) => group.id === 'money'));
        assert.deepEqual(
            addNavGroup({ restore: 'guests' }, { current }).errors.map((error) => error.key),
            ['validation.choice']
        );
    });
});

describe('menu group icons', () => {
    const UPLOAD = '3f2b8c1e-5a4d-4e6f-9b7a-1c2d3e4f5a6b';
    const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';
    const items = navItemsFor(couple).filter((item) => ['budget', 'checklist'].includes(item.id));
    const form = (fields) => ({
        group_order_planning: '1',
        group_order_money: '2',
        group_budget: 'money',
        order_budget: '1',
        show_budget: 'on',
        group_checklist: 'planning',
        order_checklist: '1',
        show_checklist: 'on',
        ...fields
    });

    it('every built-in group, the pinned group and groups of your own have a library icon by default', () => {
        for (const id of [...NAV_GROUPS.map((group) => group.id), 'pinned', 'custom'])
            assert.ok(NAV_ICON_NAMES.includes(DEFAULT_NAV_ICONS[id]), id);
        const nav = buildNav({ prefs: { pinned: ['budget'] }, context: couple, currentPath: '/' });
        assert.deepEqual(
            nav.map((group) => group.icon.name),
            ['pin', 'list', 'wallet', 'users', 'palette', 'clock']
        );
        assert.ok(nav.every((group) => group.icon.paths.length > 0));
    });

    it('every library icon is outline paths only (nothing a browser could run)', () => {
        for (const [name, paths] of Object.entries(NAV_ICONS)) {
            assert.ok(paths.length > 0, name);
            for (const d of paths) assert.match(d, /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/, name);
        }
    });

    it("shows the person's choice: a library icon or their own upload", () => {
        const prefs = { icons: { money: 'heart', planning: UPLOAD.toUpperCase() } };
        const nav = buildNav({ prefs, context: couple, currentPath: '/' });
        assert.deepEqual(nav.find((group) => group.id === 'money').icon, { name: 'heart', paths: NAV_ICONS.heart });
        assert.deepEqual(nav.find((group) => group.id === 'planning').icon, { upload: UPLOAD });
    });

    it('stored icons for unknown groups, unknown names and anything that is not an id are dropped', () => {
        const clean = normaliseNavPrefs({
            icons: { money: 'nope', guests: '<svg onload=x>', nowhere: 'heart', day: 'star', planning: 7 }
        });
        assert.deepEqual(clean.icons, { day: 'star' });
        assert.deepEqual(resolveNavIcon('constructor', 'list').name, 'list');
        assert.deepEqual(normaliseNavPrefs({ icons: ['heart'] }).icons, {});
    });

    it('the form saves a changed icon, only differences from the default, and keeps icons of groups not on it', () => {
        const { data, errors } = validateNavPrefs(form({ icon_money: 'heart', icon_planning: 'list' }), {
            items,
            current: { icons: { day: 'sun' } },
            uploads: []
        });
        assert.deepEqual(errors, []);
        assert.deepEqual(data.icons, { day: 'sun', money: 'heart' });
    });

    it("only the person's own uploads can be chosen, and a missing choice keeps the icon", () => {
        const own = validateNavPrefs(form({ icon_money: UPLOAD }), { items, current: {}, uploads: [UPLOAD] });
        assert.deepEqual(own.errors, []);
        assert.equal(own.data.icons.money, UPLOAD);

        const stolen = validateNavPrefs(form({ icon_money: OTHER }), { items, current: {}, uploads: [UPLOAD] });
        assert.deepEqual(
            stolen.errors.map((error) => error.field),
            ['icon_money']
        );
        assert.equal(stolen.values.groups.money.icon, OTHER, 'the choice is shown again');

        const kept = validateNavPrefs(form({}), { items, current: { icons: { money: 'cake' } }, uploads: [] });
        assert.equal(kept.data.icons.money, 'cake');
    });

    it('deleting an upload puts the groups that showed it back to their usual icon', () => {
        const prefs = withoutIcon({ icons: { money: UPLOAD, day: 'sun' } }, UPLOAD.toUpperCase());
        assert.deepEqual(prefs.icons, { day: 'sun' });
    });

    it('an uploaded icon is checked by its content and size, never its name', () => {
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
        const ok = validateNavIconUpload({ buffer: png, originalname: 'Rings & Bells.png' });
        assert.deepEqual(ok.errors, []);
        assert.equal(ok.data.contentType, 'image/png');
        assert.equal(ok.data.name, 'Rings & Bells');

        const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
        assert.equal(
            validateNavIconUpload({ buffer: svg, originalname: 'icon.png' }).errors[0].key,
            'navSettings.iconBadType'
        );
        const pdf = Buffer.from('%PDF-1.4');
        assert.equal(
            validateNavIconUpload({ buffer: pdf, originalname: 'icon.pdf' }).errors[0].key,
            'navSettings.iconBadType'
        );
        const big = Buffer.concat([png, Buffer.alloc(NAV_ICON_MAX_BYTES)]);
        assert.equal(
            validateNavIconUpload({ buffer: big, originalname: 'big.png' }).errors[0].key,
            'navSettings.iconTooBig'
        );
        assert.equal(validateNavIconUpload(undefined).errors[0].key, 'files.choose');
        assert.equal(validateNavIconUpload({ buffer: png, originalname: '.png' }).data.name, 'icon');
    });
});

describe('when menu changes show: straight away or after a reload', () => {
    it('takes "now" or "reload" only', () => {
        assert.deepEqual(validateMenuLive({ live: 'now' }), {
            values: { live: 'now' },
            data: { live: true },
            errors: []
        });
        assert.deepEqual(validateMenuLive({ live: 'reload' }).data, { live: false });
        for (const live of [undefined, '', 'NOW', 'true', 'toString', '__proto__', ['now']]) {
            const { data, errors } = validateMenuLive({ live });
            assert.equal(data.live, null);
            assert.deepEqual(
                errors.map((error) => error.key),
                ['navSettings.liveChoose']
            );
        }
        assert.equal(validateMenuLive(undefined).errors.length, 1);
    });
});
