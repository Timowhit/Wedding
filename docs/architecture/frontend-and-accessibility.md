# Frontend, accessibility, localization and themes

## 1. Purpose and scope

How pages are rendered and enhanced: EJS views and partials, the CSP, progressive enhancement in `public/js/app.js`, navigation and Settings arrangements, themes and custom colours, the venue layout editor, translations, search-engine and legal pages, and accessibility. Offline behaviour is in [offline-and-caching.md](offline-and-caching.md).

## 2. Components and files

| Concern              | Where                                                                                                                                                                                                                                                                                              |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Views                | `src/views/*.ejs`, `src/views/partials/` (`head`, `header`, `csrf-field`, `return-to`, `form-errors`, `flash`, field partials), `src/views/settings/` (Settings cards), `src/views/errors/`                                                                                                        |
| View helpers         | `src/utils/view-helpers.js` (`emphasize`, `fieldState`, `placeText`), `src/utils/places.js` (places a message can link to), `src/utils/assets.js` (`asset()`), `src/utils/format.js`                                                                                                               |
| Behaviour            | `public/js/app.js` (auto-submit, confirm, copy, menus, shortcuts, drag and drop, layout drag, offline banners, notices, scroll keeping), `public/js/scroll-keep.js`, `public/js/palette.js`, `public/js/date-picker.js` (date and time pickers), `public/js/nav-shortcuts.js` (menu shortcut keys) |
| Styles               | `public/css/main.css` (tokens and components), `public/css/themes.css` (generated)                                                                                                                                                                                                                 |
| Themes               | `src/themes.js` (`resolveTheme`, `customTokens`), `scripts/build-themes.js`, `PALETTES`/`THEME_MODES` in `src/constants.js`, `/css/custom/<key>.css` (`src/controllers/themes.js`)                                                                                                                 |
| Navigation           | `NAV_GROUPS` in `src/constants.js`, `src/utils/nav.js` (`buildNav`, `navContext`, `navFormRows`, `NEEDS`), `src/validators/nav.js` (`normaliseNavPrefs`, `NAV_LIMITS`), `partials/header.ejs`, `/settings/navigation`                                                                              |
| Settings arrangement | `SETTINGS_SECTIONS`, `SETTINGS_CARD_TITLES` in `src/constants.js`, `src/validators/settings-layout.js` (`normaliseSettingsLayout`), `availableCards` in `src/controllers/settings.js`, `src/utils/settings-layout.js` (`buildSettingsLayout`)                                                      |
| Venue layout         | `src/validators/layout.js` (`clampToRoom`, `findFreeSpot`, `convertPiece`), `src/models/layout.js` (`findRooms`), `src/controllers/layout.js`, layout drag in `public/js/app.js`                                                                                                                   |
| Translations         | `src/i18n/en.js`, `es.js`, `fr.js`, `pt.js`, `src/i18n/index.js` (`translate`, `SUPPORTED_LANGUAGES`), `src/middleware/i18n.js`                                                                                                                                                                    |
| SEO and legal        | `src/controllers/seo.js` (`INDEXED_PATHS`, robots, sitemap), `src/utils/legal.js` (`legalDetails`, `LEGAL_SECTIONS`, `LEGAL_UPDATED_ON`), `partials/head.ejs`                                                                                                                                      |

## 3. Current implementation and rules

### Views and the CSP

- Escape with `<%= %>`. Use `<%- %>` only for `include()` and the helpers in `utils/view-helpers.js`, which escape their own output.
- Every form includes `partials/csrf-field`. Forms in list pages also include `partials/return-to` so filters survive.
- `helmet` sets a CSP that allows only this site's scripts and styles plus the exact third-party hosts in use (Google Fonts, Spotify artwork and embed, Unsplash images). No inline `<script>`, event handlers or `style=""`. Styles go in `public/css/main.css` with its tokens; behaviour goes in `public/js/app.js`, and every feature must work without it (for example selects show their submit buttons).
- Link CSS and JS from `public/` through `asset('/css/main.css')`: it adds a hash of the file.
- Close every `<form>` and `<details>` in the template that opens it (only `add-panel-start`/`add-panel-end` split one) and never put a form inside a form: the browser silently nests what follows, so a later form posts to the wrong place and content after a folded `<details>` disappears (QA-007). `tests/unit/views-markup.test.js` checks every template.
- A message that names a control on another page links to it (CLD-095): give the control's folding section an `id`; `app.js` opens a `<details>` that a link targets, and without scripts the link still scrolls to it.
- Hide controls a viewer cannot use (`canEdit`, `isOwner`), but the route guards are what enforce access.
- Banners go in `.page-banners` after the header, never inside it.
- Notices (`partials/flash`) float at the bottom of the screen when scripts run (`@media (scripting: enabled)`), so they never move the page; without scripts they stay in the page, because only `app.js` can close them. Success and info fade; errors stay until closed.
- After a form posts and the server redirects back to the same page, `app.js` restores the scroll position (`public/js/scroll-keep.js`, `sessionStorage`, 30 seconds), except when the page shows form errors or opens at a `#anchor`. A form handled with `fetch` must call `preventDefault()` before the document `submit` listeners run. Without scripts the page opens at the top.

### Date and time fields

Every date and time field is a native `<input type="date">` or `<input type="time">` with an `id`, a `name` and a `<label for>`; never `datetime-local`, a text field or `readonly` (`tests/unit/views-markup.test.js` checks every template). The native field is the form field: its value format (`YYYY-MM-DD`, `HH:MM`), `min`, `max`, `required` and the server-side validation are unchanged, and without JavaScript the browser's own picker shows, in the colour scheme of the chosen light or dark mode. `public/js/date-picker.js` (CLD-067, owner request 2026-12-08) adds, on every page that has `<body data-picker-text>` (the `picker.*` strings, set in `partials/head.ejs`):

- a calendar or clock button inside the field, named after the label ("Choose a date for Wedding date"), that opens a picker drawn with the theme's tokens: a dialog with the month (weeks start on Sunday in English and Portuguese, Monday in Spanish and French; `min` and `max` respected; Today and, when not `required`, Clear) or hour and minute lists (12-hour with AM and PM in English, 24-hour otherwise; every 5 minutes plus a saved minute between them; a minute or AM/PM chosen before an hour starts from midnight in every language, by `pickTime`, CLD-047). Arrow keys, Page Up and Page Down (with Shift, a year), Home and End, Enter and Escape work; Tab stays inside. Alt+Down in the field opens it in place of the browser's own picker. On screens up to 40rem it is a sheet along the bottom.
- on touch, a tap anywhere in the field opens that picker: the field is made read-only for the tap (so neither the phone's picker nor its keyboard opens) and editable again when the picker closes or the tap turns into a scroll. On the sheet, a tap on the dimmed backdrop closes the picker on the backdrop's own click, never at pointerdown: closed earlier, the tap's click went through to the field beneath, now editable, and iPhone opened its own picker (CLD-083).
- with a mouse, a click that enters the field puts the caret on its first part, whichever part was clicked; once the field has focus, a click picks the part to correct.

The browser's own picker button is hidden only on enhanced fields. Panel positions are set with `element.style` from the script (allowed by the CSP, unlike `style=""` in markup), because the panel lives at the end of `<body>` so no scrolling card clips it. "Today" is the device's calendar day, as in the browser's own picker. How the browser writes the date inside the field (for example `mm/dd/yyyy`) follows the browser's language, not the app's. Date and time fields have `appearance: none`, `min-width: 0` and `max-width: 100%`, and their value is aligned to the start: Safari on iPhone otherwise draws them with its own appearance, which ignores `width: 100%`, adds the padding on top and centres the date, so the field ran past its card (CLD-080). File fields are limited the same way (CLD-062). `tests/unit/field-widths.test.js` checks these rules; Chromium cannot show the iPhone behaviour, so a change to them needs a look on an iPhone (ENG-006).

### Navigation

The groups and pages are `NAV_GROUPS` in `constants.js` (add a page to the group it belongs to, with a `needs` rule from `utils/nav.js`; ids are stored in people's choices, so never rename one); `partials/header.ejs` renders them as `<details data-dropdown>` groups through `mainNav()`. Each person can hide, rename, move, reorder and pin pages, rename and reorder groups, and give pages shortcuts (two keys pressed one after the other, such as "a" then "b"; every page starts with a default of its group's first letter, as the person sees the group's name, then its place in the group, such as "p1", from `defaultShortcuts()`; a page's own keys win; one key stored before means "g" then it; a hidden page keeps its shortcut; Shift and Caps Lock make no difference and digits are read from the key's place; `shortcutsOff` turns them all off; `navShortcuts()` lists them on the menu as `data-nav-shortcuts`, read by `public/js/nav-shortcuts.js`) on Settings > Menu (`users.nav_prefs`, cleaned by `normaliseNavPrefs` before use). They can also add groups of their own (`custom` ids `c1`…`c99`, named in `groupLabels`, at most `NAV_LIMITS.customGroups`; a new group takes the next number after `lastCustom`, so a removed group's id is not reused until the numbers go round and an old tab can't rename a newer group; `key` is null, so show `label ?? t(key)`) and remove a group in the same save that moves their pages out of it (`isRemovable`, checked from what was sent alongside the form's other mistakes: none of their pages in it, and a group of their own must hold no page at all, as it is deleted; `removed` built-in groups are off the form, back in the menu if a page they can open later is still in it, and brought back with `restore`). The add-a-group card's name field and buttons belong to the menu form (`form="nav-menu-form"` with `formaction`), so pressing Add or Bring back posts the menu's unsaved changes with it: `processAddNavGroup` validates the menu first and saves both together, or shows both forms' mistakes and saves neither. Access rules always win over those choices, and Settings is never part of them. A vendor's menu is fixed.

On Settings > Menu each group's page table becomes one block per page under 40rem (column names shown in each cell, `aria-hidden` because every control has its own label), so nothing scrolls sideways on a phone.

Menu shortcuts need a keyboard, so their Settings > Menu controls carry `.keyboard-only` and are hidden on touch-only screens (`(hover: none) and (pointer: coarse)`); the fields still post, so saving from a phone keeps them (REQ-096). Put the class on any other control that only works with a keyboard.

Every group has an icon, drawn before its name (`partials/nav-icon.ejs`). The library is `NAV_ICONS` in `utils/nav-icons.js` (outline paths on a 24-unit grid, in the text colour; names are stored, so never rename one, and each has a `navIcons.<name>` translation); `DEFAULT_NAV_ICONS` gives each built-in group, the pinned group and groups of one's own their usual icon. On Settings > Menu a person picks one per group (`icon_<group>` radio tiles; `nav_prefs.icons` stores only changes from the usual icon) or uploads pictures of their own (`nav_icons`, account-owned, see [authorization-and-tenancy.md](authorization-and-tenancy.md#menu-icons)) and picks those. `buildNav` hands each group its icon through `resolveNavIcon`: a library icon's paths, or `{ upload }` for an uploaded one. A vendor's fixed groups and the Settings link use fixed library icons.

Signed-in pages show the menu as a side header on wide screens (`.site-header--side`, CSS only; groups are sections there, not dropdowns) and as the one-row header with a menu button on narrow ones. It is shown or minimized as the person last left it (`users.sidebar_open`, migration 050; a new account starts minimized), but its groups always start closed on every page. Minimized, it is a rail of group icons: each group's `<summary>` shows only its icon (the name stays for screen readers and as a tooltip), and the group opens as a small menu beside the rail, which `app.js` treats as a dropdown again (one at a time, Escape or a click elsewhere closes it). The toggle is a form posting `POST /settings/sidebar` (`open` 1 or 0, `return_to`), so it works without JavaScript; `app.js` toggles `.site-header--collapsed` in place and sends the same form in the background (JSON answer). This brings back a saved choice that REQ-071 had removed (the old `users.sidebar_collapsed` was dropped by migration 047, CLD-039), at the owner's request (REQ-081); the `#site-nav` `:target` fallback is gone.

### Settings page

Cards are partials in `views/settings/` grouped into `SETTINGS_SECTIONS` (`constants.js`; section and card ids are stored in people's arrangements, so never rename one; a card's title key is in `SETTINGS_CARD_TITLES`). Sections are `<details>` that start folded, except one holding a form error or the card just saved: a card's form redirects to `/settings#card-<id>` through `backToCard`, which also opens that section on the next render (read once from the session), so it works without JavaScript; a share link to copy goes to the top of the page instead. Each section is a `<section>` region labelled by its `<h2>` (some screen readers flatten a heading inside `<summary>`), and every card has `id="card-<id>"`; a `#hash` opens every folded `<details>` around its target. A move is announced with the card, its section and its place (`settingsLayout.movedLive`, `movedSectionLive`); a failed save is shown (`data-layout-failed`) as well as announced; a newer save aborts one still in flight; sections a cancelled drag opened fold again. Each person's arrangement is `users.settings_layout` (cleaned by `normaliseSettingsLayout`, laid out by `buildSettingsLayout` with only the cards `availableCards` allows); it is not in `PUBLIC_COLUMNS`. Drag handles (cards any direction, sections up and down) and each card's resize grip only fill in and send the arrange form, which works without JavaScript.

Cards sit on a 12-column grid. Each card's width (`data-width`, from `settingsCardWidths`) is the person's choice in `settings_layout.widths` (whole columns from `SETTINGS_LAYOUT_LIMITS.minWidth` to `columns`), else 12 for the wide cards and 4 for the rest; the arrange form's "usual width" clears a choice, and a missing width field keeps it. The section's card list is a CSS size container: narrower than 52rem, cards under 6 columns show at 6; narrower than 30rem (phones), every card takes the whole row and the grip is hidden. While dragging, the item floats under the pointer and a dashed placeholder marks where it will land (that place is what is saved); while resizing, the card follows the pointer, taking as many columns as it needs, and settles on the nearest column on release. The grip is a `role="slider"` (arrows, Page Up/Down, Home/End). Sliding and settling use the Web Animations API and are skipped under `prefers-reduced-motion`; inline sizes are set through `element.style`, which the CSP allows (it blocks only `style=""` in markup).

### Auto-saving settings

Delete under a list row (`partials/row-actions.ejs`) is red at all times and, when the row passes a `confirm` message, opens a small panel with that message and the real Delete button (`<details class="row-actions__delete">`), so deleting takes two taps with or without JavaScript; that form carries no `data-confirm`, so there is only one confirmation (CLD-100). Other destructive forms still use `data-confirm`, which only works with JavaScript.

On phones (under 40rem) summary tiles (`.stats-grid--compact`, `.budget-summary`) sit two to a row so the page's main list starts sooner, and setup panels above a list (RSVP links, import) start folded, with a short note in the heading when something waits there (CLD-103).

Settings that only shape the signed-in person's own experience save themselves as they change (CLD-079); settings that change money, access, privacy, sharing or what other people see keep an explicit Save, and the irreversible ones a confirmation too.

| Saves itself (`data-autosave`)                                                        | Explicit Save                                                                                                                                                   |
| ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Profile (name, language), reminder emails, email notifications, appearance, Menu page | Wedding details (shared with every member; the date drives reminders, payments due and day-of), business name (shown to clients and on invoices), password      |
| Settings page arrangement (drag and drop, as before)                                  | Invites, share links and handover (sharing); member roles (confirmation) and removal (confirmation); delete or leave a wedding, become a planner (confirmation) |
| —                                                                                     | Menu page: removing a group (`data-autosave-hold`: the form waits for Save); resetting the menu or the Settings page (confirmation)                             |

A new setting goes in the explicit column unless it affects only its own person. How it works:

- The form carries `data-autosave` and ends with `partials/autosave-status` (a `role="status"` line and a Save button marked `data-autosave-submit`). Without JavaScript the button is the normal Save and the controller redirects with a notice, as everywhere.
- `public/js/autosave.js` holds the timing rules (no DOM, unit-tested): 800 ms after typing stops, 300 ms after a choice, one request at a time (a change made meanwhile is sent after the answer, so an older save can never land last), nothing sent while the form is invalid or held. `app.js` wires it to forms, posts with `Accept: application/json` and `keepalive`, sends a waiting change when the page is left, and warns before leaving a change that failed.
- The controller answers `{ saved: true }` (profile adds `reload: true` after a language change, and the page reloads in it), or 400 `{ saved: false, errors: [translated message, ...] }`. A redirect or HTML answer (expired session) counts as a failure.
- States shown: saving, saved (with a tick), refused (the server's messages), failed (connection), invalid, held. On the last four the Save button reappears and posts the form normally, so the server's usual error page, sign-in redirect or flash takes over.
- CSRF, the route guards and the validators are unchanged: auto-save is the same POST with a different `Accept` header.
- Settings > Menu is drawn before a change, so a saved move, rename or hidden page would only show after a reload. The first time a person moves a page to another group, a `<dialog>` asks whether menu changes show straight away or after a reload (REQ-094); the answer is kept on the account (`users.menu_live`: null not asked, true straight away, false after a reload; migration 055) by `POST /settings/navigation/live` (`live` = `now` or `reload`; JSON or a redirect), and the same choice sits at the top of the page (JavaScript only: without it every Save already redraws the page). Straight away, `app.js` reloads the page once a change has saved and nothing is waiting (`public/js/menu-live.js`, unit-tested). Typed fields count when the person leaves them, so the page never redraws under someone typing; the scroll position and the focused field come back (`redrawnFrom` in `scroll-keep.js`, which stores an element id only). Closing the question without an answer asks again on the next move.

### Themes

- App pages take their palette from `resolveTheme({ user })`: always the person's own palette or colours, and their own light/dark/automatic mode. Each person has one colour choice, on Settings > Appearance; for a planner it is labelled "Company colours" and changes only what that planner sees (owner decisions 2026-12-09, REQ-092). Nobody else's colours apply in the app: a planner's never recolour their clients' pages, and a wedding's own colours (Wedding colours page, `weddings.theme_colors`, routes `/colors/app` and `/colors/app/off`) style only its public website, through `siteTheme(wedding)` (default palette when unset). The old planner brand palette (`users.brand_palette`) is no longer read or written: migration 054 copied it into planners' own palette, and CLD-099 drops the column. Retired palette names (`RETIRED_PALETTES`: Champagne → Rose, Slate → Navy, retired 2026-12-08 by migration 049) fold to their successor through `foldPalette()`; other unknown stored values fall back to Rose and automatic.
- Three curated palettes are offered, plus custom colours: Rose ("Blush and gold"), Sage ("Eucalyptus") and Navy ("Midnight"); the ids are the stored values and never change, only the labels and colours. Keep the list at three unless the owner decides otherwise; to retire one, add it to `RETIRED_PALETTES` with a migration that rewrites stored values. Palettes and modes are listed in `PALETTES`/`THEME_MODES`. Palettes are defined once, with every token for light and dark, in `src/themes.js`; run `npm run build:themes` to regenerate `public/css/themes.css` (never edit it by hand).
- Custom colours (personal or a wedding's) are a key (`a85a73-4f7a59-b8862b-p`) turned into AA-safe tokens by `customTokens()` and served at `/css/custom/<key>.css`; never put colours in `style=""` (use that stylesheet, or SVG `fill` attributes as `/colors` and `/layout` do).

### Venue layout

A wedding has one or more rooms (`venue_rooms`; `findRooms` creates the first). A piece with `room_id` null is in the inventory, sized in feet; convert with `convertPiece` when it moves between units. Positions are piece centres in room units; every write goes through `clampToRoom` (and new pieces through `findFreeSpot`) in `validators/layout.js`. `public/js/app.js` repeats `clampToRoom` for dragging, so keep the two the same.

The plan drawing is `partials/floor-plan.ejs`, shared by `/layout` and the printable `/layout?print=1` (every room on a landscape A4 page with a key; Save as PDF is the export). Give each plan on a page its own `planId`, since the title and grid pattern ids come from it. Large rooms get a minimum width from `planMinWidthRem` (`src/utils/floor-plan.js`) and scroll sideways inside a focusable region rather than shrink their labels; the `.floor-plan-scroll--min-<n>` rules in `main.css` must match `PLAN_MIN_WIDTHS_REM`.

### Translations

- Every user-facing string goes through `t()` with a key in **every** language file: `en.js`, `es.js`, `fr.js` and `pt.js` (Brazilian Portuguese). Tests fail on missing, unused or mismatched keys, placeholders and `*emphasis*` marks.
- Values stored in the database (categories, statuses) are translated with prefixed keys, e.g. ``t(`rsvp.${guest.rsvp}`)``.
- `*word*` in a heading string is rendered as `<em>`; translations must not contain HTML.
- A message that sends someone to a page marks the page's words, `[Templates page](place:templates)`, with a place id from `PLACES` in `src/utils/places.js`, in all four languages. Views print such a key with `<%- placeText(key, vars) %>` (the flash partial does), which links the words for a person who can open the page and leaves plain words otherwise; `t()` always gives the plain words, so emails, the activity log and JSON never show the mark. Marks are read before `{placeholders}` are filled, so a value cannot make a link. The link uses the standard page name, not a name the person gave it in Settings > Menu. Emails are not linked yet (REQ-098).
- Dates, times, numbers and money are formatted for the language by `utils/format.js` and the formatters `middleware/i18n.js` exposes. Currency is USD in every language.

### Search engines and legal pages

- A public page passes `description` (a `meta.*` key, 70 to 160 characters in every language; a test checks) and the shared head renders it.
- Sign-in and sign-up steps (`/login`, `/register`, `/start`, `/try`) also pass `noindex: true`, as do `/offline` and the legal pages while `legalDetails().isDraft`; private public pages (wedding websites, RSVP, inquiry, invitations, unsubscribe links, calendar feed) send `X-Robots-Tag` instead, and RSVP, inquiry, invitations and unsubscribe links also send `Cache-Control: private, no-store`. A search audit therefore lists seven intended noindex pages while the legal pages are drafts (privacy and terms are the extra two), five once they are final.
- Link previews (Open Graph, `partials/head.ejs`, CLD-041): a page with a search `description` gets the product card (`og:title`, `og:description`, absolute `og:url` and `/images/og-card.png` from `siteUrl`/`pageUrl`, set in `src/app.js` from `APP_URL`). Wedding links (the published website, RSVP and invitation pages) pass `invitationPreview: true` and get a neutral card ("You're invited", `/images/og-invite.png`, no `og:url`): never the couple's names, date, photos or the link's token, because a preview reaches whoever the link is forwarded to. A new wedding link must do the same; `tests/integration/link-previews.test.js` checks it. The owner chose this on 2026-12-08. The inquiry form keeps no preview tags.
- Never block a noindex page in `/robots.txt` (crawlers could not read the noindex); it lists only `/billing/webhook`. `/sitemap.xml` lists `INDEXED_PATHS` (`controllers/seo.js`) at `APP_URL`, without draft legal pages.
- `/terms` and `/privacy` take the business name, contact email and governing law only from `legalDetails()` (`utils/legal.js`, `LEGAL_*` settings, placeholders until set); their sections are listed in `LEGAL_SECTIONS`. When their text changes in a way that matters, update `LEGAL_UPDATED_ON`. Lawyer review and settings are ENG-007.

### Accessibility and responsive layout

- Every input has a label; errors use `fieldState()` for `aria-invalid`/`aria-describedby`; icon-only or repeated buttons get an `aria-label` naming the item.
- Keyboard: visible focus, menus close with Escape, drag and drop always has a form fallback.
- Check phone (~390 px), tablet and desktop, 200 % zoom, light and dark, custom colours, reduced motion and touch targets. The README "Manual Verification Checklist" lists the browser checks.

## 4. Invariants (summary)

1. No inline script, handler or style; assets through `asset()`.
2. Persisted ids (`NAV_GROUPS` page and group ids, `SETTINGS_SECTIONS` section and card ids, palette names, stored option values) are never renamed.
3. Four languages always; no HTML in translations.
4. Server and client layout clamping stay identical.
5. `themes.css` is generated.

## 5. Dependencies

Authorization (`needs` rules and view flags mirror route guards), offline (`asset()`, banners, `data-needs-connection`), activity log (success flash keys), billing (plan banner), SEO and legal settings (owner tasks ENG-007, SHR-001).

## 6. Common mistakes

- `<%- userText %>`, or building HTML in a translation.
- A new `style="display:none"` or `onclick`; use a class or `app.js`.
- Adding an English key only, or reusing a key whose meaning differs in another language.
- Renaming a nav or settings id "for clarity", which silently resets people's choices.
- Changing `clampToRoom` on one side only.

## 7. Failure scenarios

- JavaScript blocked or failing: every form and menu still works (auto-submit selects show buttons; auto-saving settings keep their Save button; the side header's show/hide button is a form that saves and comes back).
- Unknown stored palette, nav or settings value: normalisers drop it and fall back to defaults.
- Missing translation in production: `translate` falls back to English, then the key (tests prevent this shipping).

## 8. Tests and verification

`tests/unit/i18n.test.js`, `tests/unit/themes.test.js` (AA contrast, `themes.css` up to date), `tests/unit/custom-theme.test.js`, `tests/unit/nav.test.js`, `tests/unit/settings-layout.test.js`, `tests/unit/layout.test.js`, `tests/unit/views-csp.test.js` (static check of every template), `tests/unit/views-markup.test.js` (forms and folding sections closed, no nested forms), `tests/integration/planning.test.js` (rendered pages have no inline styles or handlers), `tests/integration/nav-settings.test.js`, `tests/integration/nav-icons.test.js`, `tests/integration/side-header.test.js`, `tests/integration/seo.test.js`, `tests/integration/legal.test.js`, `tests/integration/appearance.test.js`, `tests/integration/settings-autosave.test.js` and `tests/unit/autosave.test.js` (auto-save), `tests/integration/menu-live.test.js`, `tests/unit/menu-live.test.js` and `tests/unit/scroll-keep.test.js` (Settings > Menu redrawing itself). Manual: README checklist.

## 9. Related documentation

README "Themes" and "Manual Verification Checklist" · [offline-and-caching.md](offline-and-caching.md) · [authorization-and-tenancy.md](authorization-and-tenancy.md)
