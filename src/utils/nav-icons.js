/**
 * The icon library for menu groups (Settings > Menu). Each icon is drawn on a 24-unit grid as
 * outline paths, so it takes the theme's text colour. Names are stored in people's menu choices
 * (users.nav_prefs `icons`): never rename one. Each has a `navIcons.<name>` translation.
 */
import { isUuid } from '../validators/common.js';

/** A circle as a path (two half arcs), so every icon is a list of paths. */
const circle = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
/** A rectangle as a path. */
const rect = (x, y, w, h) => `M${x} ${y}h${w}v${h}h${-w}z`;

const NAV_ICONS = Object.freeze({
    list: ['M9 6h11M9 12h11M9 18h11', 'M4 6h1M4 12h1M4 18h1'],
    calendar: [rect(3, 5, 18, 16), 'M3 10h18M8 3v4M16 3v4'],
    check: [circle(12, 12, 9), 'M8 12.5l2.5 2.5L16 9.5'],
    clock: [circle(12, 12, 9), 'M12 7v5l3 2'],
    wallet: [rect(3, 6, 18, 14), 'M3 10h18', 'M16 15h2'],
    tag: ['M3 12V4h8l10 10-8 8z', circle(7.5, 8.5, 1.5)],
    chart: ['M4 20h16', 'M7 16v-5M12 16V7M17 16v-8'],
    users: [
        circle(9, 8, 3.5),
        'M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6',
        circle(17, 9, 2.5),
        'M17 14c2.6 0 4.5 1.9 4.5 4.5'
    ],
    heart: ['M12 20s-8-4.6-8-10.5A4.3 4.3 0 0 1 12 7a4.3 4.3 0 0 1 8 2.5C20 15.4 12 20 12 20z'],
    ring: [circle(12, 15, 6), 'M9.5 6.5L12 9l2.5-2.5L13 4h-2z'],
    gift: [
        rect(3, 8, 18, 4),
        rect(5, 12, 14, 9),
        'M12 8v13',
        'M12 8C10 4 6.5 4.5 7.5 7c.4 1 2.5 1 4.5 1',
        'M12 8c2-4 5.5-3.5 4.5-1-.4 1-2.5 1-4.5 1'
    ],
    cake: [
        rect(4, 12, 16, 8),
        'M4 16c2 1.5 4 1.5 6 0s4-1.5 6 0 3 1.5 4 0',
        'M8 12V9M12 12V9M16 12V9',
        'M8 6.5v.5M12 6.5v.5M16 6.5v.5'
    ],
    glass: ['M8 3h8l-1 7a3 3 0 0 1-6 0z', 'M12 13v8M9 21h6'],
    music: ['M9 18V5l11-2v13', circle(6.5, 18, 2.5), circle(17.5, 16, 2.5)],
    camera: ['M3 8h4l2-3h6l2 3h4v12H3z', circle(12, 13.5, 3.5)],
    flower: [
        circle(12, 12, 2.5),
        'M12 9.5C10 5 14 5 12 9.5M14.5 12c4.5-2 4.5 2 0 0M12 14.5c2 4.5-2 4.5 0 0M9.5 12c-4.5 2-4.5-2 0 0'
    ],
    star: ['M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1-5.4-2.9-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z'],
    sparkle: ['M12 3c.8 4.6 2.4 6.2 7 7-4.6.8-6.2 2.4-7 7-.8-4.6-2.4-6.2-7-7 4.6-.8 6.2-2.4 7-7z', 'M19 16v4M17 18h4'],
    home: ['M3 11l9-7 9 7', 'M5 9.5V20h14V9.5', 'M10 20v-6h4v6'],
    location: ['M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z', circle(12, 9.5, 2.5)],
    file: ['M6 3h8l5 5v13H6z', 'M14 3v5h5', 'M9 13h7M9 17h7'],
    folder: ['M3 6h6l2 2h10v12H3z'],
    mail: [rect(3, 5, 18, 14), 'M3 6l9 7 9-7'],
    bell: ['M6 16V11a6 6 0 0 1 12 0v5l2 2H4z', 'M10 20.5a2 2 0 0 0 4 0'],
    palette: [
        'M12 3a9 9 0 0 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4C21 6.6 17 3 12 3z',
        circle(7.5, 11, 1),
        circle(10, 7, 1),
        circle(15, 7, 1)
    ],
    briefcase: [rect(3, 7, 18, 13), 'M9 7V4h6v3', 'M3 13h18'],
    pin: ['M9 3h6l-1 6 3 3v2H7v-2l3-3z', 'M12 14v7'],
    sliders: ['M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0', circle(16, 6, 2), circle(10, 12, 2), circle(18, 18, 2)],
    sun: [
        circle(12, 12, 4),
        'M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4'
    ]
});

/** The library's icon names, in the order the settings form offers them. */
const NAV_ICON_NAMES = Object.freeze(Object.keys(NAV_ICONS));

/**
 * Each group's icon until the person picks one: built-in groups, the pinned group, and any group
 * of the person's own. (A vendor's fixed groups and the Settings link name theirs in header.ejs.)
 */
const DEFAULT_NAV_ICONS = Object.freeze({
    planning: 'list',
    money: 'wallet',
    guests: 'users',
    style: 'palette',
    day: 'clock',
    planner: 'briefcase',
    pinned: 'pin',
    custom: 'star'
});

/**
 * What to draw for a group: a library icon's paths, or the address of the person's own upload.
 * An unknown name falls back to the default (a stored choice is cleaned before it gets here).
 * @param {string|null|undefined} choice - A library name or an uploaded icon's id (UUID).
 * @param {string} fallback - The default library name.
 * @returns {{name: string, paths: readonly string[]}|{upload: string}}
 */
const resolveNavIcon = (choice, fallback) => {
    if (typeof choice === 'string' && Object.hasOwn(NAV_ICONS, choice))
        return { name: choice, paths: NAV_ICONS[choice] };
    if (isUuid(choice)) return { upload: choice.toLowerCase() };
    const name = Object.hasOwn(NAV_ICONS, fallback) ? fallback : DEFAULT_NAV_ICONS.custom;
    return { name, paths: NAV_ICONS[name] };
};

export { DEFAULT_NAV_ICONS, NAV_ICONS, NAV_ICON_NAMES, resolveNavIcon };
