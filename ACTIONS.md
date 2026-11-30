# Your to-do list

Things only you can do. I remove each one once it's done, so everything in the list is still open; the chores at the end stay. Follow this file, not older instructions in the chat.

Nothing here stops me building.

## 1. Merge the new pull requests, then update the Render database

Merge each once its checks have passed and it is no longer marked as a draft. They are independent, so the order doesn't matter; if one shows a conflict after another is merged, tell me and I'll fix it.

- [Timowhit/Wedding#28](https://github.com/Timowhit/Wedding/pull/28): guest RSVP links
- [Timowhit/Wedding#29](https://github.com/Timowhit/Wedding/pull/29): import guests from a spreadsheet
- [Timowhit/Wedding#30](https://github.com/Timowhit/Wedding/pull/30): a simple wedding website
- [Timowhit/Wedding#31](https://github.com/Timowhit/Wedding/pull/31): gifts and thank-you notes

Then, on your computer, in the project folder, with `.env` pointing at Render:

```bash
git checkout main
```

```bash
git pull origin main
```

```bash
npm run migrate
```

This adds migrations `026` to `028`. Then delete the branches `rsvp`, `guest-import`, `website` and `gifts` on GitHub.

## 2. (Optional) Turn on reminder emails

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

## 3. Check that PDFs open in your browsers

Files are downloaded in a locked-down mode so nothing in them can run on the site. Open a PDF from **Event day → Files** in each browser you use (Chrome, Firefox, Safari, and on your phone). It should either show the PDF or download it. If one shows an empty or blocked page instead, tell me which browser.

# Ongoing chores

Not tasks to finish: things to check from time to time.

## Keep an eye on file storage

Uploaded files are stored in your Render database. Each wedding can use up to 250 MB, and each person can upload up to 1 GB in total. Render shows the database size on the database's page. If you get close to your plan's limit, tell me and I'll move files to cheaper storage.

Playground trials are small and are deleted after a day without use, whenever someone starts a new trial. If you want them cleared even when nobody starts one, add a daily Render Cron Job running `npm run cleanup-trials` (optional).
