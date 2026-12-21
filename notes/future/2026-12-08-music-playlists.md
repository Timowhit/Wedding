# Music page: live search, custom sections, a player-only list, signing in and playlist export

- **Status:** PROPOSED, partly approved. On 2026-12-08 the owner chose Spotify with no in-app sign-in (section 8). M1, M2, M3 (with M4's hint) and M5's copy-and-paste export are tasks REQ-085 to REQ-088 in [actions.md](../actions.md). REQ-088 is built and waits for its hand check in the Spotify desktop app (2026-12-20); REQ-085, REQ-086 and REQ-087 are built and archived. The shared-account playlist (M5, option b) and everything else here stay unapproved.
- **Date:** 2026-12-08, checked against `main` at commit `291df50`.
- **Source:** the owner's improvement list in the project chat on 2026-12-08 ("all is for wedding"). The music items, in the owner's words: "allow searching song by name and show search results as they type, allow configuration of music sections (add, edit, reorder, delete), allow sign in to play from the app itself, allow a link to create the playlist in the order set in app, the music list should just use the iframe, remove the outside portion and just keep the reordering and deletion next to each iframe".
- **Method:** read the music page (`src/views/music.ejs`, `src/controllers/music.js`, `src/models/music.js`, `src/services/spotify.js`, the DJ player in `public/js/app.js`, `MUSIC_SECTIONS` in `src/constants.js`), the CSP in `src/app.js`, [integrations-and-notifications.md](../../docs/architecture/integrations-and-notifications.md) and REQ-028 in [archive.notes.md](../archive.notes.md); checked the music services' current developer rules on the web (sources in section 9). No code was changed and no tests were run for this write-up.

## 1. What exists today

- `/music` (any member reads, editors change) has six fixed sections (`MUSIC_SECTIONS`: Processional, Ceremony, Cocktail Hour, First Dance, Reception, Last Dance), named through `music.section.<slug>` in all four languages.
- Songs come from Spotify only: a server-side search with the app's own keys (client credentials, no Spotify sign-in, `SPOTIFY_CLIENT_ID`/`SECRET`), or a pasted Spotify link read through oEmbed (no keys). The form sends only the Spotify id; the server looks the details up.
- `music_tracks` stores per wedding: section name, Spotify track id, title, artist, cover URL, `sort_order`. No Spotify account data and no tokens.
- Each song row shows cover, title, artist, a "Preview" `<details>` holding Spotify's embed `<iframe>`, ↑/↓ forms and Remove. Each section also has a "Play section" player (Spotify's iFrame API in `app.js`) that plays the songs in order.
- Spotify's embed already plays **whole songs** for anyone signed in to Spotify Premium in that browser, and 30-second previews otherwise. That sign-in happens inside Spotify's own player; the app never sees it.

## 2. The five requests, and what each depends on

| #   | Request                                                           | Needs a music-service decision?                                                           | Rough effort              |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------- |
| M1  | Search by song name, results appear while typing                  | No (uses the existing search). Quota risk, see section 4, M1                              | Small (1 day)             |
| M2  | Music sections: add, rename, reorder, delete                      | No                                                                                        | Medium (2 to 3 days)      |
| M3  | Song list is just the player, with reorder and delete beside each | No                                                                                        | Small (1 day)             |
| M4  | Sign in to play from the app                                      | **Yes.** Already true through Spotify's player; a real app sign-in is blocked (section 3) | None to large, by option  |
| M5  | A link that creates the playlist in the app's order               | **Yes.** No service offers this without a sign-in; there are workarounds (section 4, M5)  | Small to large, by option |

M1 to M3 can be built on today's Spotify setup whatever the owner chooses for M4 and M5, and do not change after it.

## 3. Choosing a music service

The blocker for M4 and M5 is not code: it is who is allowed to use each service's developer API.

| Service                       | Search                                                                | Play in the app                                                                                       | Create a playlist in the person's account                                                                                               | Cost and who may use it                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Spotify, as today**         | Yes (client credentials)                                              | Yes, through the embed; whole songs when the listener is signed in to Premium inside Spotify's player | Only with Spotify sign-in (OAuth), see the next column                                                                                  | Free. Since February 2026 an app in development mode works for **at most 5 allow-listed Spotify users** and its owner needs Premium. Lifting that ("extended quota") is open only to registered organisations with **at least 250,000 monthly active users** and a launched service. Spotify says development mode "should not be relied on as a foundation for building or scaling a business". So an in-app Spotify sign-in, and playlist creation through it, cannot serve customers. |
| **Apple Music (MusicKit JS)** | Yes (catalog search with a developer token, no sign-in)               | Yes, MusicKit JS in the page; whole songs for Apple Music subscribers, previews otherwise             | Yes: `POST /v1/me/library/playlists` with the person's Music User Token, which MusicKit JS keeps in the browser                         | Apple Developer Program membership (about US$99 a year). No user cap found. A second song catalog: songs saved from Spotify do not carry over. Forum reports of sign-in failures on MusicKit JS v3 (a `Referrer-Policy` fix is reported).                                                                                                                                                                                                                                                |
| **YouTube**                   | Yes, but `search.list` is capped at 100 calls a day for the whole app | Yes, YouTube embed; ads and music videos rather than album tracks                                     | Yes with Google sign-in, at 50 quota units per call: one 40-song playlist costs about 2,050 of the 10,000 daily units for the whole app | Free within quota. The `youtube` scope needs Google's app verification. Live search for every planner does not fit 100 searches a day.                                                                                                                                                                                                                                                                                                                                                   |

**Recommendation: stay on Spotify and do not add an app-level Spotify sign-in.** The page already runs on Spotify, the embed already gives "sign in and play whole songs" without the app holding any account, and the playlist link can be met by the copy-and-paste export in section 4 (M5) at no cost. Revisit Apple Music if customers ask for it, or a real Spotify sign-in if Spotify's rules change or the business qualifies.

## 4. Proposal per request

### M1. Search while typing

- The existing GET `/music?q=` form stays and works without JavaScript.
- `app.js` adds live search to that form: after 2 or more characters and a pause of about 350 ms, it fetches a results fragment (the same `music-results` partial the page already renders, from a new GET `/music/search?q=` with the same `member` guard and `searchLimiter`) and replaces the list. Earlier requests are cancelled, results announce through an `aria-live` region, and Enter still submits the form.
- Each result keeps its "Add to section" form (POST with CSRF, as today). Nothing from the result list is trusted: the server still looks the track up by id.
- **Quota risk:** live search sends many more Spotify requests than a submit button. Spotify does not publish development-mode quotas, reports a "search result cap of 10" for new apps, and answers 429 `QUOTA_EXCEEDED` with unpublished cooldowns. Mitigation: debounce, minimum length, a short in-memory cache of recent queries (a few minutes, per query, no personal data), and a 429 shown as the existing "search is unavailable, add by link instead" message. Spotify's terms on commercial use of the Web API are an owner check before launch (section 7).

### M2. Configurable sections

- New table `music_sections (id, wedding_id, name, preset, sort_order)`, owned by the wedding; `music_tracks` gains `section_id` (foreign key, `ON DELETE CASCADE`), replacing the free-text `section` column through a new migration that creates the six current sections for every existing wedding and moves each song across. New weddings get the same six.
- `preset` keeps the six defaults translated (`music.section.<slug>`) until someone renames one; a renamed or new section shows the name as typed (1 to 60 characters, trimmed, unique per wedding, case-insensitive).
- Editors can add, rename, move up/down and delete. Deleting a section with songs asks for confirmation and says how many songs go with it. At least one section must remain. Limit about 20 sections per wedding.
- Wedding templates do not copy music today (`music_tracks` is only used by `models/music.js`); whether a planner's template should carry its sections is left for later. The six section-name translation keys stay for the presets.

### M3. Player-only song list

- Each song row becomes Spotify's embed `<iframe>` (compact, 80 px), with ↑, ↓ and Remove beside it on wide screens and under it on phones. The separate cover, title, artist and "Preview" `<details>` go.
- Accessibility stays: the iframe's `title` and each button's `aria-label` name the song, and the list stays an `<ol>` so the order is announced.
- Costs: one iframe per song is heavier (a 40-song reception loads 40 players). Keep `loading="lazy"` so only visible players load. The "Play section in order" player stays above each section, since it is what a DJ uses on the day.
- Reorder stays server forms (works without JavaScript); drag-and-drop could come later as progressive enhancement.

### M4. Sign in to play

- Recommended (Spotify, as today): no app sign-in. A short hint tells people that signing in to Spotify Premium in Spotify's player plays whole songs. The app stores nothing new.
- With Apple Music: a "Connect Apple Music" button per person (not per wedding) runs MusicKit JS `authorize()`; the token stays in that browser. Signing out of the app does not sign out of Apple.
- A real Spotify sign-in is not proposed while the 5-user limit applies.

### M5. Create the playlist in the app's order

- Recommended (Spotify, no sign-in): a **"Copy songs for Spotify"** button per section (and one for the whole list) copies the songs' `https://open.spotify.com/track/…` links, one per line, in the app's order. Pasted into an empty playlist in the Spotify desktop app, they are added in that order. Without JavaScript, a plain-text page `/music/export.txt?section=…` shows the same list to copy. This must be checked by hand in the Spotify desktop app before it is promised (it does not work in the phone app).
- Option b, not approved (the owner asked on 2026-12-08 whether a link could create the playlist in Spotify itself). Spotify has no URL that builds a playlist from a list of songs, and no link that plays songs in a set order without a playlist. The closest is **one Forever Planner Spotify account**: the app signs in to its own account only (inside the development-mode limit), creates the playlist there in the app's order and shows "Open in Spotify"; the couple or DJ plays it in order and can save it. Costs and risks: the playlists live publicly under the app's account, so names must be neutral (never the couple's names or date); Spotify says development mode should not be relied on for a business; unpublished rate limits (429); the account's refresh token expires after six months, so the owner re-links it; one stored token becomes a secret. Revisit after REQ-088 if customers find copy-and-paste too fiddly.
- With Apple Music: "Create in Apple Music" creates a library playlist named after the wedding and section, with the songs in order; songs only on Spotify are listed as not found.
- With YouTube: an unofficial `youtube.com/watch_videos?video_ids=…` link plays the songs in order as an unsaved list without any sign-in, but it is undocumented and may stop working.

## 5. Guests and who signs in

- The music page is for wedding members only (couple, planner, team, and a vendor such as a DJ only if a later change allows it). Guests never see it; the public wedding website and RSVP pages are unchanged.
- "Sign in" in this proposal means each member signing in to their **own** music account, in their own browser. No one signs in on behalf of a guest, and the app never gets a guest's music account. Guest song requests on the RSVP form are not part of this request; if wanted, they would be a separate proposal (data: one song per guest, shown only to editors).

## 6. Data stored

| Option                     | New data                                                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Any (M1 to M3)             | `music_sections` rows (names typed by editors); a short in-memory search cache with no personal data                                                  |
| Spotify, no sign-in (rec.) | Nothing else. No Spotify account ids, tokens or listening data                                                                                        |
| Apple Music                | Developer key as a new secret (`APPLE_MUSIC_KEY_ID`, `TEAM_ID`, private key); each song's Apple id. User tokens stay in the browser, not the database |
| YouTube                    | Google OAuth refresh token per person (encrypted), YouTube video ids; a privacy-policy update                                                         |

## 7. Failure behaviour and risks

- Spotify not configured: as today, no search box; add by link and the players still work. Spotify down, slow or 429: "Search is unavailable right now; add a song by its Spotify link" and nothing is saved, with live search falling back to the submit button.
- Embeds blocked (school or venue networks, privacy extensions): each song still shows its title in the iframe's accessible name and a small "Open in Spotify" text link stays beside the controls, so the list is never empty.
- Event day: the music page is not part of offline day-of mode; Spotify needs a connection. The DJ should use Spotify's own offline downloads, which the copy-and-paste export makes easy. Say so in the page hint.
- Migration M2 moves every saved song; it needs an upgrade test from today's schema (songs in all six sections, empty weddings, templates).
- CSP: Spotify hosts are already allowed. Apple Music or YouTube would add their script and frame hosts to `helmet`'s CSP.
- Licensing: the app only embeds the services' own players and links; it does not host or stream audio, so no music licence is needed for that. Spotify's Developer Terms on commercial use of search, and Apple's MusicKit terms if chosen, are an owner check (a future `ENG-` task) before launch.

## 8. Owner decision

**Which music service should the music page build on?**

1. **Spotify, no in-app sign-in (recommended).** Play through Spotify's player, "copy songs" export for playlists. No cost, small effort.
2. **Add Apple Music** next to Spotify for in-app sign-in and real playlist creation. About US$99 a year, large effort (about 1 to 2 weeks).
3. **Spotify with in-app sign-in.** Only usable by 5 people until Spotify grants extended access, which needs 250,000 monthly users.
4. **YouTube.** Free, but 100 searches a day for the whole app and verification by Google.

Whatever the answer, M1 to M3 can become tasks; M4 and M5 follow the chosen service.

**Answer (owner, 2026-12-08, in the project thread):** option 1, keep Spotify with no in-app sign-in. Tasks REQ-085 to REQ-088 follow.

## 9. Sources (checked 2026-12-08)

- Spotify quota modes (development mode: 5 users, owner Premium; extended quota: organisations, 250k MAU): https://developer.spotify.com/documentation/web-api/concepts/quota-modes
- TechCrunch, 2026-02-06, development mode changes and Spotify's statement: https://techcrunch.com/2026/02/06/spotify-changes-developer-mode-api-to-require-premium-accounts-limits-test-users/
- Third-party trackers of 2026 Spotify changes (search cap, refresh tokens, 429 `QUOTA_EXCEEDED`; secondary sources): https://vorplabs.com/agent-tools/spotify-api-changes, https://www.endpoint51.com/blog/spotify-api-2026-changes/
- Apple Music API, create a library playlist: https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist ; MusicKit JS v3 sign-in issue: https://developer.apple.com/forums/thread/837028
- YouTube Data API quota costs (playlists 50 units, search 100 calls a day, 10,000 units default): https://developers.google.com/youtube/v3/determine_quota_cost
