import { SETTINGS_SECTIONS } from '../constants.js';
import { collectErrors, readText } from './common.js';

/** `order` is the highest position number the arrange form takes. */
const SETTINGS_LAYOUT_LIMITS = Object.freeze({ order: 99 });

const SECTION_IDS = SETTINGS_SECTIONS.map((section) => section.id);
const CARD_IDS = SETTINGS_SECTIONS.flatMap((section) => section.cards);
const ORDER_PATTERN = /^\d{1,2}$/;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The known ids from `list`, once each, in their order. */
const knownIds = (list, known) =>
    Array.isArray(list) ? [...new Set(list.filter((id) => typeof id === 'string' && known.includes(id)))] : [];

/**
 * Cleans a stored Settings arrangement (users.settings_layout) before use: unknown sections and
 * cards, repeats, and a card listed in a second section are dropped.
 * @param {unknown} raw - The stored JSON.
 * @returns {{sections: string[], cards: Object<string, string[]>}}
 */
const normaliseSettingsLayout = (raw) => {
    const prefs = isObject(raw) ? raw : {};
    const placed = new Set();
    const cards = {};
    for (const [sectionId, list] of Object.entries(isObject(prefs.cards) ? prefs.cards : {})) {
        if (!SECTION_IDS.includes(sectionId)) continue;
        const ids = knownIds(list, CARD_IDS).filter((id) => !placed.has(id));
        ids.forEach((id) => placed.add(id));
        if (ids.length > 0) cards[sectionId] = ids;
    }
    return { sections: knownIds(prefs.sections, SECTION_IDS), cards };
};

/**
 * The whole arrangement, every section and card included, from (cleaned) choices: chosen places
 * first, then everything else in its default section and order.
 * @param {{sections?: string[], cards?: Object<string, string[]>}} prefs - Cleaned choices.
 * @returns {{sections: string[], cards: Object<string, string[]>}}
 */
const fullSettingsLayout = (prefs) => {
    const sections = [...(prefs.sections ?? [])];
    SECTION_IDS.forEach((id) => sections.includes(id) || sections.push(id));
    const placed = new Set(Object.values(prefs.cards ?? {}).flat());
    const cards = Object.fromEntries(sections.map((id) => [id, [...(prefs.cards?.[id] ?? [])]]));
    for (const section of SETTINGS_SECTIONS) {
        section.cards.filter((id) => !placed.has(id)).forEach((id) => cards[section.id].push(id));
    }
    return { sections, cards };
};

/** Reads a position field: a whole number from 0 to the limit, or an error. */
const readOrder = (fail, field, raw) => {
    if (!ORDER_PATTERN.test(raw) || Number(raw) > SETTINGS_LAYOUT_LIMITS.order) {
        fail(field, 'settingsLayout.badOrder', { max: SETTINGS_LAYOUT_LIMITS.order });
        return null;
    }
    return Number(raw);
};

/** Sorts ids by their new position, keeping the current order between equal positions. */
const byPosition = (ids, position, currentIndex) =>
    [...ids].sort((a, b) => position[a] - position[b] || currentIndex(a) - currentIndex(b));

/**
 * The arrange form (also what the page's drag and drop sends): each shown section's position, and
 * each shown card's section and position. Cards and sections not on the form (not usable now) keep
 * their places, so arranging in one wedding never upsets another.
 * @param {object} body - req.body
 * @param {{available: string[], current: object}} options - Cards on the form; the stored choices.
 * @returns {{values: {sections: Object, cards: Object}, data: {sections: string[], cards: Object<string, string[]>}, errors: Array}}
 */
const validateSettingsLayout = (body = {}, { available, current }) => {
    const { errors, fail } = collectErrors();
    const full = fullSettingsLayout(normaliseSettingsLayout(current));
    const onForm = CARD_IDS.filter((id) => available.includes(id));
    const shownSections = full.sections.filter((id) => onForm.some((card) => full.cards[id].includes(card)));

    const values = { sections: {}, cards: {} };
    const sectionPosition = {};
    for (const id of shownSections) {
        const raw = readText(body[`section_order_${id}`]);
        values.sections[id] = { order: raw };
        sectionPosition[id] = readOrder(fail, `section_order_${id}`, raw);
    }
    const cardSection = {};
    const cardPosition = {};
    const currentSection = (card) => full.sections.find((id) => full.cards[id].includes(card));
    for (const id of onForm) {
        const section = readText(body[`card_section_${id}`]);
        const order = readText(body[`card_order_${id}`]);
        values.cards[id] = { section, order };
        if (!SECTION_IDS.includes(section)) fail(`card_section_${id}`, 'validation.choice');
        cardSection[id] = SECTION_IDS.includes(section) ? section : currentSection(id);
        cardPosition[id] = readOrder(fail, `card_order_${id}`, order);
    }
    if (errors.length > 0) return { values, data: null, errors };

    // Shown sections take the new order in the slots they held; the others stay where they were.
    const sortedShown = byPosition(shownSections, sectionPosition, (id) => full.sections.indexOf(id));
    const sections = full.sections.map((id) => (shownSections.includes(id) ? sortedShown.shift() : id));

    const globalIndex = (card) => CARD_IDS.indexOf(card) + 1000 * full.sections.indexOf(currentSection(card));
    const cards = {};
    for (const sectionId of sections) {
        const list = byPosition(
            onForm.filter((card) => cardSection[card] === sectionId),
            cardPosition,
            (card) => (full.cards[sectionId].includes(card) ? full.cards[sectionId].indexOf(card) : globalIndex(card))
        );
        // A card not on the form goes back right after the card it followed, or first.
        const stored = full.cards[sectionId];
        stored.forEach((card, index) => {
            if (onForm.includes(card)) return;
            const before = stored
                .slice(0, index)
                .reverse()
                .find((other) => list.includes(other));
            list.splice(before ? list.indexOf(before) + 1 : 0, 0, card);
        });
        cards[sectionId] = list;
    }
    return { values, data: { sections, cards }, errors };
};

export { SETTINGS_LAYOUT_LIMITS, fullSettingsLayout, normaliseSettingsLayout, validateSettingsLayout };
