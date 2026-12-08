import { SETTINGS_SECTIONS } from '../constants.js';
import { collectErrors, readText } from './common.js';

/**
 * `order` is the highest position number the arrange form takes. Card widths are columns of a
 * `columns`-wide grid, from `minWidth` (narrower cards squeeze their forms) to the whole row.
 */
const SETTINGS_LAYOUT_LIMITS = Object.freeze({ order: 99, minWidth: 3, columns: 12 });

/** Cards with wide tables or many choices start the whole row wide; the others a third of it. */
const WIDE_CARDS = Object.freeze(['menu', 'appearance', 'members', 'weddings']);
const DEFAULT_WIDTH = 4;

const SECTION_IDS = SETTINGS_SECTIONS.map((section) => section.id);
const CARD_IDS = SETTINGS_SECTIONS.flatMap((section) => section.cards);
const ORDER_PATTERN = /^\d{1,2}$/;
const WIDTH_PATTERN = /^\d{1,2}$/;

const isWidth = (value) =>
    Number.isInteger(value) && value >= SETTINGS_LAYOUT_LIMITS.minWidth && value <= SETTINGS_LAYOUT_LIMITS.columns;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The known ids from `list`, once each, in their order. */
const knownIds = (list, known) =>
    Array.isArray(list) ? [...new Set(list.filter((id) => typeof id === 'string' && known.includes(id)))] : [];

/**
 * Cleans a stored Settings arrangement (users.settings_layout) before use: unknown sections and
 * cards, repeats, a card listed in a second section, and widths out of range are dropped.
 * @param {unknown} raw - The stored JSON.
 * @returns {{sections: string[], cards: Object<string, string[]>, widths: Object<string, number>}}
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
    const widths = Object.fromEntries(
        Object.entries(isObject(prefs.widths) ? prefs.widths : {}).filter(
            ([id, width]) => CARD_IDS.includes(id) && isWidth(width)
        )
    );
    return { sections: knownIds(prefs.sections, SECTION_IDS), cards, widths };
};

/**
 * How many grid columns each card spans: the person's choice, else the card's default.
 * @param {{widths?: Object<string, number>}} prefs - Cleaned choices.
 * @returns {Object<string, number>} Every card id with its width.
 */
const settingsCardWidths = (prefs) =>
    Object.fromEntries(
        CARD_IDS.map((id) => [
            id,
            prefs.widths?.[id] ?? (WIDE_CARDS.includes(id) ? SETTINGS_LAYOUT_LIMITS.columns : DEFAULT_WIDTH)
        ])
    );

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
    return { sections, cards, widths: { ...(prefs.widths ?? {}) } };
};

/** Reads a position field: a whole number from 0 to the limit, or an error. */
const readOrder = (fail, field, raw) => {
    if (!ORDER_PATTERN.test(raw) || Number(raw) > SETTINGS_LAYOUT_LIMITS.order) {
        fail(field, 'settingsLayout.badOrder', { max: SETTINGS_LAYOUT_LIMITS.order });
        return null;
    }
    return Number(raw);
};

/** Reads a width field: '' for the card's default, a column count in range, or an error. */
const readWidth = (fail, field, raw) => {
    if (raw === '') return null;
    const width = WIDTH_PATTERN.test(raw) ? Number(raw) : NaN;
    if (!isWidth(width)) {
        fail(field, 'settingsLayout.badWidth', {
            min: SETTINGS_LAYOUT_LIMITS.minWidth,
            max: SETTINGS_LAYOUT_LIMITS.columns
        });
        return undefined;
    }
    return width;
};

/** Sorts ids by their new position, keeping the current order between equal positions. */
const byPosition = (ids, position, currentIndex) =>
    [...ids].sort((a, b) => position[a] - position[b] || currentIndex(a) - currentIndex(b));

/**
 * The arrange form (also what the page's drag and drop and resizing send): each shown section's
 * position, and each shown card's section, position and width ('' for its default). Cards and
 * sections not on the form (not usable now) keep their places and widths, so arranging in one
 * wedding never upsets another; so does a card whose width field is missing altogether.
 * @param {object} body - req.body
 * @param {{available: string[], current: object}} options - Cards on the form; the stored choices.
 * @returns {{values: {sections: Object, cards: Object}, data: {sections: string[], cards: Object<string, string[]>, widths: Object<string, number>}, errors: Array}}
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
    const widths = { ...full.widths };
    const currentSection = (card) => full.sections.find((id) => full.cards[id].includes(card));
    for (const id of onForm) {
        const section = readText(body[`card_section_${id}`]);
        const order = readText(body[`card_order_${id}`]);
        const hasWidth = body[`card_width_${id}`] !== undefined;
        const width = readText(body[`card_width_${id}`]);
        values.cards[id] = { section, order, width: hasWidth ? width : String(full.widths[id] ?? '') };
        if (!SECTION_IDS.includes(section)) fail(`card_section_${id}`, 'validation.choice');
        cardSection[id] = SECTION_IDS.includes(section) ? section : currentSection(id);
        cardPosition[id] = readOrder(fail, `card_order_${id}`, order);
        if (hasWidth) {
            const chosen = readWidth(fail, `card_width_${id}`, width);
            if (chosen === null) delete widths[id];
            else if (chosen !== undefined) widths[id] = chosen;
        }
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
    return { values, data: { sections, cards, widths }, errors };
};

export {
    SETTINGS_LAYOUT_LIMITS,
    fullSettingsLayout,
    normaliseSettingsLayout,
    settingsCardWidths,
    validateSettingsLayout
};
