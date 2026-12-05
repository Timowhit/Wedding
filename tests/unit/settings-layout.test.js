import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_SECTIONS } from '../../src/constants.js';
import { buildSettingsLayout } from '../../src/utils/settings-layout.js';
import {
    SETTINGS_LAYOUT_LIMITS,
    normaliseSettingsLayout,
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
        assert.deepEqual(clean, { sections: ['account'], cards: { account: ['profile'], wedding: ['details'] } });
        for (const raw of [null, 'x', [], 4])
            assert.deepEqual(normaliseSettingsLayout(raw), { sections: [], cards: {} });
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
});
