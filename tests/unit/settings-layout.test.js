import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_SECTIONS } from '../../src/constants.js';
import { buildSettingsLayout } from '../../src/utils/settings-layout.js';
import {
    SETTINGS_LAYOUT_LIMITS,
    normaliseSettingsLayout,
    settingsCardWidths,
    validateSettingsLayout
} from '../../src/validators/settings-layout.js';

const ALL = SETTINGS_SECTIONS.flatMap((section) => section.cards);
const shape = (layout) => layout.map((section) => `${section.id}:${section.cards.join(',')}`);

describe('settings page: sections and cards, arranged by each person', () => {
    it('without choices, sections and cards come in their default order, with only what the person can use', () => {
        const available = ['details', 'members', 'profile', 'password', 'reminders', 'appearance', 'leave'];
        const layout = buildSettingsLayout({ prefs: {}, available });
        assert.deepEqual(shape(layout), [
            'wedding:details,members,leave',
            'account:profile,password',
            'preferences:reminders,appearance'
        ]);
        assert.equal(layout[0].key, 'settingsSection.wedding');
    });

    it('stored choices move sections and cards, including into another section', () => {
        const prefs = { sections: ['preferences', 'wedding'], cards: { preferences: ['appearance', 'profile'] } };
        const layout = buildSettingsLayout({ prefs, available: ALL });
        assert.deepEqual(layout[0].id, 'preferences');
        assert.deepEqual(layout[0].cards.slice(0, 2), ['appearance', 'profile']);
        assert.ok(!layout.find((section) => section.id === 'account').cards.includes('profile'));
        assert.deepEqual(
            layout.map((section) => section.id),
            ['preferences', 'wedding', 'account', 'weddings']
        );
    });

    it('stored choices are cleaned: unknown ids, repeats and a card listed twice are dropped', () => {
        const clean = normaliseSettingsLayout({
            sections: ['account', 'nope', 'account', 3],
            cards: { account: ['profile', 'ghost', 'profile'], wedding: ['profile', 'details'], nope: ['members'] }
        });
        assert.deepEqual(clean, {
            sections: ['account'],
            cards: { account: ['profile'], wedding: ['details'] },
            widths: {}
        });
        for (const raw of [null, 'x', [], 4])
            assert.deepEqual(normaliseSettingsLayout(raw), { sections: [], cards: {}, widths: {} });
    });

    it('stored widths are kept only for known cards and whole column counts in range', () => {
        const clean = normaliseSettingsLayout({
            widths: { profile: 6, password: 2, details: 13, menu: 7.5, ghost: 6, invite: '6', members: 12, leave: 3 }
        });
        assert.deepEqual(clean.widths, { profile: 6, members: 12, leave: 3 });
        assert.deepEqual(normaliseSettingsLayout({ widths: ['x'] }).widths, {});
    });

    it('every card has a width: the chosen one, else the whole row for wide cards and a third for the rest', () => {
        const widths = settingsCardWidths({ widths: { profile: 7, menu: 5 } });
        assert.deepEqual(Object.keys(widths).sort(), [...ALL].sort());
        assert.equal(widths.profile, 7);
        assert.equal(widths.menu, 5);
        assert.equal(widths.password, 4);
        for (const wide of ['appearance', 'members', 'weddings']) assert.equal(widths[wide], 12);
        assert.equal(SETTINGS_LAYOUT_LIMITS.columns, 12);
        assert.equal(SETTINGS_LAYOUT_LIMITS.minWidth, 3);
    });
});

describe('the arrange form', () => {
    const available = ['details', 'members', 'profile', 'password'];
    const form = (fields = {}) => ({
        section_order_wedding: '1',
        section_order_account: '2',
        card_section_details: 'wedding',
        card_order_details: '1',
        card_section_members: 'wedding',
        card_order_members: '2',
        card_section_profile: 'account',
        card_order_profile: '1',
        card_section_password: 'account',
        card_order_password: '2',
        ...fields
    });

    it('turns positions and sections into stored choices', () => {
        const { data, errors } = validateSettingsLayout(
            form({ section_order_account: '0', card_section_members: 'account', card_order_members: '0' }),
            { available, current: {} }
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data.sections.slice(0, 2), ['account', 'wedding']);
        assert.deepEqual(data.cards.account.slice(0, 3), ['members', 'profile', 'password']);
        const layout = buildSettingsLayout({ prefs: data, available });
        assert.deepEqual(shape(layout), ['account:members,profile,password', 'wedding:details']);
    });

    it('cards not on the form (not usable now) keep their place', () => {
        const current = { cards: { account: ['invite', 'profile', 'password'] } };
        const { data, errors } = validateSettingsLayout(form(), { available, current });
        assert.deepEqual(errors, []);
        assert.equal(data.cards.account[0], 'invite');
        assert.ok(!data.cards.wedding.includes('invite'));
    });

    it('refuses an unknown section and a position that is not a number', () => {
        const { errors, values } = validateSettingsLayout(
            form({ card_section_details: 'nowhere', card_order_profile: 'first', section_order_wedding: '-1' }),
            { available, current: {} }
        );
        const fields = errors.map((error) => `${error.field}:${error.key}`).sort();
        assert.deepEqual(fields, [
            'card_order_profile:settingsLayout.badOrder',
            'card_section_details:validation.choice',
            'section_order_wedding:settingsLayout.badOrder'
        ]);
        assert.equal(values.cards.profile.order, 'first');
        assert.equal(SETTINGS_LAYOUT_LIMITS.order, 99);
    });

    it('saves chosen widths, and the usual width clears a choice', () => {
        const current = { widths: { details: 9, profile: 5 } };
        const { data, errors } = validateSettingsLayout(
            form({ card_width_members: '6', card_width_details: '', card_width_password: '12' }),
            { available, current }
        );
        assert.deepEqual(errors, []);
        assert.deepEqual(data.widths, { profile: 5, members: 6, password: 12 });
    });

    it('a card without a width field, or not on the form, keeps its stored width', () => {
        const current = { widths: { profile: 5, business: 8 } };
        const { data, errors, values } = validateSettingsLayout(form(), { available, current });
        assert.deepEqual(errors, []);
        assert.deepEqual(data.widths, { profile: 5, business: 8 });
        assert.equal(values.cards.profile.width, '5');
        assert.equal(values.cards.details.width, '');
    });

    it('refuses a width that is not a whole column count from 3 to 12, and keeps what was sent', () => {
        for (const bad of ['2', '13', '0', 'wide', '6.5', '-4', '100']) {
            const { errors, values, data } = validateSettingsLayout(form({ card_width_profile: bad }), {
                available,
                current: {}
            });
            assert.deepEqual(
                errors.map((error) => `${error.field}:${error.key}`),
                ['card_width_profile:settingsLayout.badWidth'],
                bad
            );
            assert.deepEqual(errors[0].vars, { min: 3, max: 12 });
            assert.equal(values.cards.profile.width, bad);
            assert.equal(data, null);
        }
    });
});
