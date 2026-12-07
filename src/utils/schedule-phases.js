import { SCHEDULE_PHASES } from '../constants.js';

/**
 * Splits schedule items into the parts of the day that have items, in SCHEDULE_PHASES order.
 * Items keep their order within a part.
 * @param {Array<{phase: string}>} items
 * @returns {{headed: boolean, groups: Array<{phase: string, items: Array<Object>}>}} `headed` is
 *   false when every item is the event itself, so a schedule without setup or teardown looks as
 *   it always did, with no headings.
 */
const groupByPhase = (items) => {
    const groups = SCHEDULE_PHASES.map((phase) => ({
        phase,
        items: items.filter((item) => (item.phase ?? 'event') === phase)
    })).filter((group) => group.items.length > 0);
    return { headed: groups.some((group) => group.phase !== 'event'), groups };
};

export { groupByPhase };
