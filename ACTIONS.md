# Your to-do list

Things only you can do. I remove each one once it's done, so everything in the list is still open; the chores at the end stay. Follow this file, not older instructions in the chat.

Nothing here stops me building.

## 1. Merge the ready PRs, in this order

All have been reviewed, fixed and tested. Merge them **one at a time, in the order below**. After each merge, the next one may briefly show a conflict in `notes.txt` or `README.md`: I watch for the merge and fix it within minutes, then merge the next. If GitHub shows any other conflict, tell me instead of using its editor.

- [Timowhit/Wedding#37](https://github.com/Timowhit/Wedding/pull/37): day-of mode, the event-day schedule as big "Mark done" buttons on a phone. It adds migration `031`.
- [Timowhit/Wedding#38](https://github.com/Timowhit/Wedding/pull/38): budget "what if": try other plans, guest counts and a cost per guest, see the total, and keep the plans if you like them.
- [Timowhit/Wedding#40](https://github.com/Timowhit/Wedding/pull/40): planner time tracking (Planner → Time): hours per client wedding, with an hourly rate and the amount to bill. It adds migration `032`.
- [Timowhit/Wedding#41](https://github.com/Timowhit/Wedding/pull/41): activity log (Planning → Activity): who changed what in a wedding, and when. It adds migration `033`.

Then delete the branches `dayof`, `whatif`, `time` and `activity` on GitHub (and `compare` and `ics` if they are still there).

## 2. Update the Render database

Do this after step 1. Some pages show an error until it has run. On your computer, in the project folder, with `.env` pointing at Render:

```bash
git checkout main
```

```bash
git pull origin main
```

```bash
npm run migrate
```

It adds every migration up to `033` that Render doesn't have yet (`030` from #36, `031` from #37, `032` from #40 and `033` from #41).

## 3. (Optional) Turn on reminder emails

Without this nothing is sent, and nothing breaks.

1. On Render, open your web service, then **Environment**. Add `SMTP_HOST`, `SMTP_PORT` (usually `587`), `SMTP_USER`, `SMTP_PASS` and `FROM_EMAIL` from your email provider. Resend, Postmark, Brevo and Mailgun all have free tiers. Invite emails start working too.
2. On Render, choose **New → Cron Job**:
   - **Repository:** `Timowhit/Wedding`, branch `main`
   - **Build command:** `npm install`
   - **Command:** `npm run reminders`
   - **Schedule:** `30 14 * * *`. The schedule is in UTC: 14:30 UTC is 7:30 in Denver in winter and 8:30 in summer.
   - **Environment:** the same variables as the web service. At least `DB_URL`, `DB_SSL_INSECURE`, `SESSION_SECRET` (the same value, or unsubscribe links break), `APP_URL`, `APP_TIME_ZONE` and the SMTP settings.
3. Click **Trigger Run** to test it.

Cron Jobs are a paid Render instance type.

## 4. Check that PDFs open in your browsers

Files are downloaded in a locked-down mode so nothing in them can run on the site. Open a PDF from **Event day → Files** in each browser you use (Chrome, Firefox, Safari, and on your phone). It should either show the PDF or download it. If one shows an empty or blocked page instead, tell me which browser.

# Ongoing chores

Not tasks to finish: things to check from time to time.

## Keep an eye on file storage

Uploaded files are stored in your Render database. Each wedding can use up to 250 MB, and each person can upload up to 1 GB in total. Render shows the database size on the database's page. If you get close to your plan's limit, tell me and I'll move files to cheaper storage.

Playground trials are small and are deleted after a day without use, whenever someone starts a new trial. If you want them cleared even when nobody starts one, add a daily Render Cron Job running `npm run cleanup-trials` (optional).
