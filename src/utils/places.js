/**
 * Places in the app that a message can send someone to (notes/future/2026-12-09-place-links.md).
 * A translation marks the words that name one, [Templates page](place:templates), and placeText()
 * turns them into a link for a person who can open that page. Ids are stored in the four
 * translation files, so never rename one; a path can change here alone. The link itself is built
 * by placeText() in view-helpers.js.
 *
 * `can` only decides whether the words become a link. It is not access control: the page's
 * route checks the person again.
 */
const signedIn = (locals) => Boolean(locals.user);
const planner = (locals) => Boolean(locals.user?.isPlanner);

const PLACES = Object.freeze({
    templates: { href: '/templates', can: signedIn },
    agency: { href: '/agency', can: planner },
    'settings-notifications': { href: '/settings#notifications-heading', can: signedIn },
    'settings-business': { href: '/settings#business-heading', can: planner },
    'settings-invite': { href: '/settings#invite-heading', can: signedIn }
});

export { PLACES };
