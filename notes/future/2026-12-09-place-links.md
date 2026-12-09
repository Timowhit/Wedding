# Place links: when a message tells someone to go somewhere, make it a link

- **Status:** APPROVED and first round BUILT (REQ-098, see the archive). The owner first asked for a write-up only ("Don't build this now", design review, 2026-12-09), then chose "Build all three" for the remaining design-review items the same day (P1). Claude decided P2 (the standard page name) and P3 (app pages first; emails later), open to the owner.
- **Date:** 2026-12-09, checked against `main` at commit `fa55265`.
- **Source:** the owner in the project chat, 2026-12-09, during the design review: "when a message says the person needs to do something (for example, “On a wedding's checklist, open 'Save as template'”), turn the page name into a link to that area."
- **Related:** CLD-095 (archive) fixed the one example by hand on the Templates page. This proposal is the general rule, so the next message does not need its own fix.

## 1. The user problem

Messages across the app send people somewhere without taking them there. They have to find the page in the menu, which may be renamed, hidden or in another group (Settings > Menu), and then find the control on it. Examples in `src/i18n/en.js` today:

| Key                                             | Text (English)                                         | Where it should lead                        |
| ----------------------------------------------- | ------------------------------------------------------ | ------------------------------------------- |
| `templates.empty.checklist`, `.schedule`        | On a wedding's checklist, open “Save as template”.     | `/checklist#checklist-save-template` (done) |
| `templates.limit`                               | Delete one on the Templates page first.                | `/templates`                                |
| `agency.joinWeddingsHint`                       | You can leave at any time from the Company page.       | `/agency`                                   |
| `navSettings.savedLive`                         | The menu shows your changes on the next page you open. | (none: no place named)                      |
| `notify.paymentFailedBody` (email)              | Please update your card on the Billing page.           | `/billing` (absolute URL in an email)       |
| `settings.customHint`                           | Used when “Your own colours” is chosen above.          | same page: `#` anchor                       |
| `seating.tableRemoved`, `seating.unseatedSaved` | Its guests are back in “Not seated yet”.               | same page: the unseated list                |

A full inventory is step 1 of the plan; a rough search finds 10 to 20 such strings.

## 2. Proposal

1. **A list of places.** A small table in `src/utils/places.js`: an id (`checklist.saveTemplate`), its path and anchor (`/checklist#checklist-save-template`), and the rule for who can open it, reusing the `needs` rules of `NAV_GROUPS` (`utils/nav.js`) and the role helpers. Ids are stable; paths can change in one place.
2. **A placeholder in translations.** Translations stay plain text with no HTML (`CLAUDE.md`). A message marks the words that name a place: `'On a wedding’s checklist, open [Save as template](place:checklist.saveTemplate).'` in every language, each wrapping its own words.
3. **One view helper.** `placeText(key, vars)` in `utils/view-helpers.js` escapes the text, then turns each marked place into `<a href="…">words</a>` when the signed-in person can open it for the active wedding, and into the plain words otherwise (a viewer, a vendor, no active wedding, a plan without the feature). Flash notices and emails get the same treatment (emails with absolute URLs from `APP_URL`).
4. **Opening the right part.** Links point at an `id`; `app.js` already opens a folded section that a link targets (CLD-095), and without JavaScript the page scrolls to it.
5. **A guard against regressions.** `tests/unit/i18n.test.js` checks that every place id in every language exists in the table, that all four languages mark the same places, and flags new English strings that say "open “…”" or "on the … page" without a mark.

## 3. Rules it must keep

- No HTML in translations; the helper builds the link and escapes everything else.
- Hiding a link is not access control: the target route still checks the role.
- A renamed or hidden menu page still links by its path, and the words stay the translation's (not the person's own menu name), unless the owner wants the person's name used (decision P2).
- Works without JavaScript; all four languages.

## 4. Effort and risk

About one day: the table, the helper, converting the inventory in four languages, and the tests. Risk is low (text and links only, no data or permission change). The main cost is translation review for every converted string.

## 5. Decisions for the owner

- **P1:** build it, and when (suggested: after the open design-review PRs merge).
- **P2:** should a link show the person's own name for a page they renamed in Settings > Menu, or the standard name?
- **P3:** include emails (billing, reminders) in the first round, or app pages only?
