# Offline and caching

## 1. Purpose and scope

How the event-day pages keep working with a weak or missing connection, how saved copies are kept private to one wedding and one person, and how browser caching of signed-in pages and static assets works. Event-day reliability is P0: a wrong or stale schedule on the day is a critical failure.

## 2. Components and files

| Concern                                     | Where                                                                                                                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Service worker                              | `public/sw.js` (`VERSION`, `EVENT_PATHS`, `routeFor`, `strategyFor`, `shouldStore`, `weddingAction`, `markSavedCopy`, `savePages`)       |
| Registration, save requests, banners, forms | `public/js/app.js` (`[data-needs-connection]`, `[data-offline-queue]`, `data-signed-out`, `data-offline`, the "Save for offline" button) |
| Offline tick queue                          | `public/js/tick-queue.js` (precached)                                                                                                    |
| Wedding header on every render              | `src/app.js` (`X-FP-Wedding`, skipped when `res.locals.publicPage`; background saves send `X-FP-Background` and keep the flash)          |
| Offline page                                | `src/controllers/offline.js`, `src/views/offline.ejs`, `src/views/partials/offline-banner.ejs`                                           |
| Day-of mode                                 | `src/views/day-of.ejs`, `src/controllers/schedule.js` (`DAY_OF_FRESH = 'updated=1'`)                                                     |
| Signed-in `no-store`                        | `src/middleware/auth.js` `setCurrentUser`                                                                                                |
| Hashed asset URLs                           | `src/utils/assets.js` `assetUrl` (exposed to views as `asset()`)                                                                         |

## 3. Current implementation and data flow

- `sw.js` is registered by `app.js` on signed-in pages only.
- **Static files** (`/css/`, `/js/`, `/images/`): stale-while-revalidate from `fp-static-<VERSION>`; `main.css`, `themes.css`, `tick-queue.js`, `app.js` and `date-picker.js` are precached with the offline page on install.
- **Event-day pages** (`EVENT_PATHS`: `/schedule`, `/schedule/day`, `/layout`, `/vendors`, `/vendors/<uuid>`, `/offline`): network first with a 4-second timeout (`NETWORK_TIMEOUT_MS`), then the last good copy, marked with `data-saved-copy` so the page always shows the "offline copy" banner, even on venue Wi-Fi without internet. Only pages read on the day belong in that list.
- **Every other page**: network only, with `/offline` when the network fails. A form sent offline also gets `/offline`.
- `shouldStore` keeps only `200`, same-origin, non-redirected responses that are not `/login`.
- The schedule page asks the worker to save the event-day pages on every online visit and when someone taps "Save for offline" (`savePages`, background requests marked `X-FP-Background`).
- **Privacy across weddings and people:** every rendered page names its wedding in `X-FP-Wedding` (`none` when signed out or without one). When that changes, the worker drops its saved pages (`weddingAction`), so an offline copy never outlives a wedding switch, a sign-in as someone else or an expired session. After sign-out, the sign-in page (`data-signed-out`) removes the saved pages and the worker; not with `Clear-Site-Data`, because browsers can hold the redirect while they clear their cache. That cleanup needs the sign-in page to load online with JavaScript on; otherwise the saved pages stay until the worker sees a different wedding or the site data is cleared. Signed-in responses are `private, no-store`, including a member's view of the wedding website (an unpublished preview), while signed-out visitors of a published site get `private, no-cache`; the custom colour stylesheets (`/css/custom/<key>.css`) stay `public, immutable` for everyone.
- **Freshness after a change:** a page loaded right after a change carries `?updated=1`, so it is never served from, or stored in, the cache with its one-off flash.
- **Forms on saved pages** carry `data-needs-connection`: disabled on a saved copy or offline.
- **Setup, event and teardown** (`schedule_items.phase`, REQ-005): day-of mode lists the three parts in that order, each under its own heading when any item is not the event, inside one `[data-dayof-list]` wrapper. The queue reads the rows in page order, so "next up" on the device and on the server (`findScheduleItems` orders by part, then time from `SCHEDULE_DAY_STARTS_AT`) stay the same; keep that order in both places.
- **Last-minute changes** on day-of mode (REQ-005) are part of the page, so a saved copy shows them as of when it was saved, under the page's offline status.
- **Offline status on day-of mode** (REQ-005): instead of the general banner (`hideOfflineBanner`), the page has one status line (`[data-offline-status]`, filled in by `app.js`): "Ready without signal: saved on this phone at …" (the worker's `pageStatus` reads the saved copy's `Date` header), "Saving…", "Not saved on this phone" (the save failed), "No connection. You're seeing this page as it was at …" (offline or a saved copy), or "This browser can't keep pages" (no service worker). Its times and the general banner's are written by `savedTimeText` (`public/js/tick-queue.js`) in the page language and the zone in `<body data-time-zone>` (the wedding's zone, CLD-082, else `APP_TIME_ZONE`), so they read like the server's own times beside them, not the device's settings (CLD-047). When the saved copy is older than the page on screen (more than 2 seconds: a tick lands on `?updated=1`, which is never stored), `app.js` asks the worker to save the page again, so the copy that works without signal includes the latest ticks. Without JavaScript the line stays hidden and the needs-connection hint says what works.
- **Day-of ticks are the one exception** (`data-offline-queue`): `app.js` keeps a tick made offline in `localStorage` per wedding (helpers in `public/js/tick-queue.js`, ids and true/false only) and posts it to the same route later with a fresh CSRF token, using `fetch`, which the worker leaves alone. That route must therefore stay a "set to" operation, never a toggle. Sign-out clears the queue. With JavaScript, every tick goes into the queue first, online too: with a connection it is posted at once with the page's own token (`X-FP-Background`, so the success message waits for the page loaded next), and a request that fails or gets no answer within 15 seconds leaves it "waiting to send" instead of landing on `/offline`. Each tick also sends when it was tapped (`tapped_at`, milliseconds since 1970); the server keeps that as `done_at` within limits (`readTapTime` in `src/validators/schedule.js`: never later than now, at most two days old, the queue's own limit; otherwise now), and day-of mode shows it under each done item as "Tapped at …" in the wedding's zone (CLD-053). A form posted without JavaScript sends no tap time and gets now.
- Signed-in responses are `Cache-Control: private, no-store`, so Back after sign-out shows nothing private. Downloads (files, `.ics`) also send `private, no-store`.
- Assets are linked through `asset('/css/main.css')`, which adds a hash of the file, so browsers and the worker never show a new page with an old stylesheet.
- Old caches (`fp-*` not of the current `VERSION`) are deleted on activation.

## 4. Rules and invariants

1. Bump `VERSION` in `sw.js` when what is cached changes meaning (new cached path, changed page structure the cache relies on, changed storage rules).
2. Add a path to `EVENT_PATHS` only if it is read on the day and safe to show stale; it must still send `X-FP-Wedding`, and its forms need `data-needs-connection`.
3. Never cache POST responses, redirects, error pages, `/login`, public pages or another person's data. Never imply that unsaved work is available offline.
4. Only the day-of tick is queued offline. Any other offline write needs the same design: idempotent "set to" route, per-wedding storage of ids and values only, fresh token on replay, cleared on sign-out.
5. Every page must keep working without the worker and without JavaScript.

## 5. Dependencies

Authorization (the saved copy is only as private as the `X-FP-Wedding` signal), schedule times and time zones (QA-001, CLD-047), the celebration and flash systems (background saves must not consume them), asset hashing, the offline banner partial, translations of offline strings in all four languages.

## 6. Common mistakes

- Adding a page to `EVENT_PATHS` without bumping `VERSION`, or without checking that it sets `X-FP-Wedding`.
- Rendering a page with `res.locals.publicPage` on a signed-in route (it would stop the wedding check).
- Linking a stylesheet or script without `asset()`.
- Redirecting after a day-of change without `?updated=1`.

## 7. Failure scenarios and recovery

| Situation                                        | Behaviour                                                            |
| ------------------------------------------------ | -------------------------------------------------------------------- |
| No signal                                        | saved event-day page with the offline banner; other pages `/offline` |
| Weak signal (over 4 s)                           | saved copy now, refreshed in the background                          |
| Captive portal or Wi-Fi without internet         | `data-saved-copy` keeps the banner visible                           |
| Wedding switched, other person signs in, expired | saved pages dropped on the next rendered response                    |
| Signed out                                       | sign-in page removes the caches and the worker                       |
| Nothing saved yet and offline                    | `/offline` (precached) or a plain 503 text response                  |

## 8. Tests and verification

`tests/unit/sw.test.js` (routing, storage rules, wedding changes, saved-copy marking, offline POST, `pageStatus`), `tests/unit/tick-queue.test.js`, `tests/integration/offline.test.js`, `tests/integration/day-of.test.js`, `tests/integration/emergency.test.js`, `tests/unit/assets.test.js`. Manual: on a phone, load `/schedule`, go offline (airplane mode), reopen `/schedule`, `/schedule/day` and a vendor page, then switch weddings and sign out (ENG-006).

## 9. Related documentation

README "Offline event day" · [frontend-and-accessibility.md](frontend-and-accessibility.md) · [authorization-and-tenancy.md](authorization-and-tenancy.md)
