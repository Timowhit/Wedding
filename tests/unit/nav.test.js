import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildNav, navItemsFor } from '../../src/utils/nav.js';
import { NAV_LIMITS, normaliseNavPrefs, validateNavPrefs } from '../../src/validators/nav.js';

const couple = {
    hasWedding: true,
    isPlanner: false,
    isPlannerWedding: false,
    canViewInvoices: false,
    inspiration: false
};
const planner = { hasWedding: true, isPlanner: true, isPlannerWedding: true, canViewInvoices: true, inspiration: true };
const ids = (group) => group.items.map((item) => item.id);

describe("the menu: built from the defaults and the person's choices", () => {
    it('without choices it lists the default groups and pages the person can open', () => {
        const nav = buildNav({ prefs: {}, context: couple, currentPath: '/budget' });
        assert.deepEqual(
            nav.map((group) => group.id),
            ['planning', 'money', 'guests', 'day']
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
            ['money', 'planning', 'guests', 'day']
        );
        assert.deepEqual(ids(nav[0]), ['vendors', 'checklist', 'budget']);
        assert.equal(nav[0].label, 'Spending');
        assert.equal(nav[0].items[1].label, 'To do');
        assert.equal(nav[0].items[2].shortcut, 'b');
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
            keys: { budget: 'b', vendors: 'B', checklist: '!!', guests: 'b' }
        });
        assert.deepEqual(clean.groups, ['money']);
        assert.deepEqual(clean.layout, { money: ['budget'] });
        assert.deepEqual(clean.hidden, ['budget']);
        assert.deepEqual(clean.pinned, ['vendors']);
        assert.deepEqual(clean.labels, {});
        assert.deepEqual(clean.groupLabels, { money: 'Spending' });
        assert.deepEqual(clean.keys, { budget: 'b' });
    });

    it('anything that is not an object becomes no choices', () => {
        for (const raw of [null, undefined, 'x', 3, []]) {
            assert.deepEqual(normaliseNavPrefs(raw), {
                groups: [],
                layout: {},
                hidden: [],
                pinned: [],
                labels: {},
                groupLabels: {},
                keys: {}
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
        assert.deepEqual(data.layout.money, ['checklist', 'vendors', 'budget']);
        assert.deepEqual(data.hidden, ['vendors']);
        assert.deepEqual(data.pinned, ['budget']);
        assert.deepEqual(data.labels, { checklist: 'To do' });
        assert.deepEqual(data.groupLabels, { money: 'Spending' });
        assert.deepEqual(data.keys, { checklist: 't' });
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
        assert.deepEqual(data.layout.day, ['guests']);
        assert.equal(data.keys.guests, undefined, 'g starts a shortcut, so it is never kept as one');
    });

    it('refuses a shared or unusable shortcut, a long name, an unknown group and a bad position', () => {
        const { errors, values } = validateNavPrefs(
            form({
                key_budget: 'x',
                key_vendors: 'X',
                key_checklist: 'g',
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
            'key_checklist:navSettings.keyReserved',
            'key_vendors:navSettings.keyTaken',
            'label_budget:validation.tooLong',
            'order_checklist:navSettings.badOrder'
        ]);
        assert.equal(values.items.budget.key, 'x');
        assert.equal(values.groups.money.label, 'y'.repeat(NAV_LIMITS.label + 1));
    });
});
