import { fullSettingsLayout, normaliseSettingsLayout } from '../validators/settings-layout.js';

/**
 * The Settings page as one person sees it: their arrangement of sections and cards, with only the
 * cards they can use and no empty section.
 * @param {{prefs: unknown, available: string[]}} options - Stored choices (cleaned here); usable card ids.
 * @returns {{id: string, key: string, cards: string[]}[]}
 */
const buildSettingsLayout = ({ prefs, available }) => {
    const full = fullSettingsLayout(normaliseSettingsLayout(prefs));
    return full.sections
        .map((id) => ({
            id,
            key: `settingsSection.${id}`,
            cards: full.cards[id].filter((card) => available.includes(card))
        }))
        .filter((section) => section.cards.length > 0);
};

export { buildSettingsLayout };
