# Forever Planner

A server-rendered wedding planning app for **professional wedding planners and their clients**. Planners run every client wedding from one dashboard; couples join their wedding as clients for free, and couples without a planner can plan their own wedding here too. Each wedding has a budget, guest list and RSVPs, vendors, a checklist, decisions for the couple to approve, an event-day schedule, a seating chart, playlists and an inspiration board. The whole app is available in English, Spanish, French and Brazilian Portuguese, in five colour themes.

## Tech Stack

| Layer      | Technology                                                   |
| ---------- | ------------------------------------------------------------ |
| Runtime    | Node.js 22.9+ (ES modules)                                   |
| Server     | Express 5                                                    |
| Templating | EJS (server-side rendering with partials)                    |
| Database   | PostgreSQL via the `pg` connection pool                      |
| Sessions   | `express-session` stored in PostgreSQL (`connect-pg-simple`) |
| Security   | `helmet` (CSP), CSRF tokens, `express-rate-limit`, scrypt    |
| Sign-in    | Email + password, optional Google (Passport, OAuth only)     |
| Tests      | `node:test` (built in) against a real PostgreSQL database    |
| Quality    | ESLint 9, Prettier, GitHub Actions CI                        |

There is no frontend framework, bundler or TypeScript. `public/js/app.js` is a small progressive-enhancement script; every feature works with JavaScript turned off.

## Features

- **Landing page** (`/` when signed out): written for planners, with the founding offer (a lifetime discount for the first 100 planners: 40% for the first 20, 30% for the next 30, 20% for the next 50) and the live number of spots left, what changes for a planner (answers without chasing, nothing slipping, looked-after clients), real screenshots, a pricing section (`#pricing`) with the three plans and the free trial, and a "Coming next" list. Every call to action says "Start now".
- **Terms and Privacy** (`/terms`, `/privacy`): public pages linked from every footer and from the sign-up form. The business name, contact email and governing law come from `LEGAL_*` settings; until all three are set the pages show placeholders and say they are a draft.
- **Planner accounts**: an all-weddings dashboard (next deadlines, each wedding's next appointment, open and returned decisions, budget status, confirmed guests, overdue tasks, search and filters, monthly workload), client weddings, a business name and a brand palette clients see
- **Founding planners**: the first 100 planners get a numbered founding spot when they add their first client wedding (or take one over)
- **Handover**: a couple who started on their own can bring in a planner, who becomes the owner while the couple stay on as clients
- **Decisions**: the planner asks, the couple approve or send back with a note. In a planner's client wedding, a decision can name one of the planner's checklist templates (**When approved, add tasks from**): the first time the couple approves it, that template's tasks are added to the checklist, dated from the wedding day, and the planner's "decision answered" email says how many. Reopening and approving again adds nothing more; a deleted template adds nothing
- **Event-day schedule**: times, places, vendors with tap-to-call numbers, setup notes and a plan B per item; an end time earlier than the start (a party until 1 AM) ends the next day, up to 12 hours on; printable. Each item belongs to setup, the event or teardown: setup and teardown become their own checklists in day-of mode and never appear on the guest website. Day-of mode lists the last 24 hours of schedule and emergency changes (who and when) for the team; vendors don't see them
- **Seating chart**: tables with seat counts (plus-ones included), guest groups, a table picker per guest and drag and drop
- **Reminder emails**: one morning summary per person, only when something needs attention: booked vendors' payments and checklist tasks that are overdue or due within 7 days, and decisions waiting on them, across every wedding where they are owner, editor or client. Switch it off in Settings or with the one-click unsubscribe link in every email. Sent by `npm run reminders` from a daily scheduled job
- **Event emails** (with email set up): the planner hears about each new inquiry; a wedding's owners hear when a guest answers or changes their RSVP; whoever asked a decision hears when it is approved or sent back (with the comment). Each person turns these off in Settings > Email notifications. Invoices can be emailed to the wedding's clients from the invoice page (replies go to the planner, and the page lists each send). Planners get a notice 3 days before their trial ends, when a payment fails and when a paid subscription ends. Every email the app sends is recorded in `email_log` (who, what kind, when, sent or failed; never the subject or text)
- **Templates**: save a wedding's checklist or event-day timeline as your own template, then add it to another wedding in two taps. Checklist due dates are stored as days before the wedding and worked out again from each wedding's date; tasks already on the list are skipped. Timeline templates keep times, the part of the day, places, notes and plan B, but not the vendor or contact. Whole-wedding templates keep a wedding's tasks, schedule, budget categories and plans, vendors (name and kind) and custom fields; add one to the active wedding, or start a planner's new client wedding from it. Manage them at `/templates`
- **Custom fields** (`/fields`): a wedding's own fields for guests, vendors and tasks (text, number, yes/no or a choice, up to 10 each), filled in on their forms and shown in the lists
- **Offline event day**: once the event-day schedule has been opened online, the schedule (and its print view), the vendor list and the vendors on the schedule keep working with no connection, with tap-to-call numbers and a banner showing when the copy was saved. Day-of mode says plainly whether it is ready without signal (and since when), and saves itself again after each tick so the offline copy is current. Other pages show a friendly offline page. Signing out removes everything saved on the device
- **Contracts and payments**: each vendor has a page with its contract (total, signed date, a link to the signed document, what's included, cancellation terms) and a payment schedule with "Mark paid". The budget counts booked vendors' contracts and shows Committed · Paid · Still owed; overdue and upcoming payments appear on each wedding's dashboard and, across all weddings, on the planner dashboard. The event-day schedule shows what each vendor's contract includes
- **Themes**: three palettes (Blush and gold, Eucalyptus, Midnight), or your own colours (main, second, accent and a background tint, adjusted where needed to stay readable), each in light, dark or automatic mode. Settings > Appearance shows every change at once and saves it by itself
- **Wedding colours** (`/colors`): the wedding's palette of up to 12 named swatches, added with a colour picker, a hex code, or a photo (uploaded or taken with the camera): the browser suggests the photo's main colours and the photo never leaves the device. Editors can apply the palette to the app for everyone in that wedding
- **Venue layout** (`/layout`): one or more rooms or floors (tabs; `?room=`), each drawn to scale (feet or metres) with the seating tables (showing how many are seated) and fixtures such as the dance floor, stage, bar and entrance. Drag pieces or move them with the arrow keys; every piece on a plan has a form for its position, size and rotation, and pieces always stay inside the room. An inventory beside the plan holds seating tables not placed yet and pieces kept for later; place them one by one or all tables at once, and move pieces between rooms. Saved for offline use with the event-day pages
- **Checklist priorities and owners**: each task can be high, normal or low priority and assigned to a member of the wedding ("For Ana"); filters for Mine and High priority
- **Meals and access needs**: each guest has a meal choice (the wedding's meals are suggested) and accessibility needs; the guest list counts meals for everyone not declined, and the seating chart flags guests with access needs
- **Calendar** (`/calendar`): a month of wedding days, open tasks, unpaid booked-vendor payments and open decisions across all your weddings (planners can pick one); a Monday-first grid plus an agenda, agenda only on phones
- **Calendar events and sync**: add an event from the calendar, either just for you or as an appointment in a wedding you can edit; edit and delete them (and appointments of weddings you edit) from the agenda. A private link (`/calendar/feed/<token>.ics`, off until you turn it on) lets Google Calendar, Apple Calendar or Outlook subscribe to wedding days, appointments, your events and deadlines (titles, dates, times, places; never notes or amounts). As on the schedule, an appointment's or event's end time earlier than its start (a dinner until 12:30 AM) ends the next day, up to 12 hours on
- **Search** (`/search`): guests, vendors, tasks, decisions and event-day items across all your weddings; each result opens in its wedding
- **Wrap-up**: after the wedding day, the dashboard shows what is still owed, booked vendors to rate (1-5 stars and notes) and a button that adds dated wrap-up tasks. The owner can archive the wedding: it leaves active lists, the calendar and reminders, and can be brought back
- **Progress badge and celebrations**: a ring at the top right shows the wedding's checklist progress and opens to the next three tasks. Ticking a task off brings a short confetti burst across the whole width and a message, with a bigger one at 25%, 50%, 75% and 100%. Ticks within 8 seconds of each other stack up to five bursts and the message clears sooner each time (4 s down to 1 s) so the next task is in reach (CSS only; still for people who prefer reduced motion)
- **Files** (`/files`): contracts, floor plans, inspiration photos and other files for each wedding, stored in PostgreSQL. Photos show as a grid; vendor pages show and upload that vendor's files. PDF, photos, Word, Excel and text up to 10 MB each and 250 MB per wedding; types are checked from the file's contents
- **Library** (`/library`, planners): your own email, follow-up and proposal templates with `{couple}`, `{date}`, `{days_left}` and `{planner}` filled in for a wedding (copy, open in your email app or print), and questionnaires you build once and send to any wedding. Couples answer them on `/questionnaires`; you read the answers there
- **Business** (`/business`, planners on Professional and Agency, and during the trial): how your business is doing, read-only. **Money**: invoiced and collected this month and this year, still owed and overdue, and a month-by-month table for the last 12 months, from the invoices of the weddings you run (archived ones included). **Sales pipeline**: leads by stage, follow-ups due, and how many of the leads that came in during those 12 months were booked rather than lost. **Workload**: weddings per month for the next 12 months and the hours you logged this month. **Weddings at risk**: each current wedding with overdue tasks, decisions past their due date, overdue vendor payments, overdue client installments or more committed than its budget, plus whether it is within 30 days or has no date, with a button to open it. Only you see these figures
- **Company** (`/agency`, planners; starting one needs the Agency plan): a planning company of up to 5 planners, the administrator included, under the administrator's one Agency subscription, which covers every planner in it. The administrator invites planners by email (single use, only for that address, 7 days), withdraws invites, renames the company and removes planners; a planner can leave at any time. Before joining, a planner is told what the administrator will see of their work (totals only, never individual leads or time entries). Being in a company gives no access to anyone's weddings, leads or time; each stays with the planner who has it, also after they leave
- **Leads** (`/leads`, planners): your sales pipeline, one column per stage (inquiry, consultation, proposal sent, contract pending, booked, lost), with each couple's date, guests, budget, where they found you and a follow-up date. Follow-ups due today or earlier are marked, and counted on the planner dashboard. **Book** creates the client wedding from the lead's name, date and budget (optionally from one of your wedding templates) and opens it. Only you see your leads. Turn on your **inquiry form** for a public link couples can use to ask about your services: each inquiry becomes a new lead, due for follow-up that day. Spam is kept out by a hidden trap field, a limit per address and at most 50 form inquiries a day; turning it off keeps its link for when it comes back on, and a new link replaces the old one
- **Automations** (`/automations`, planners on Professional or Agency): rules you set once that apply in every client wedding you plan. When a vendor is booked (any, or one category) or a decision is approved (any, or one whose title contains a word), the tasks of one of your checklist templates are added, dated from the wedding day. Each rule runs once per vendor or decision, never after the wedding day, and never in a couple's own wedding; a rule that fails is shown in the run history without undoing the booking or approval. Up to 20 rules
- **Invoices** (`/invoices`, planner weddings): bill your clients from your **service packages** (kept in your Library) or lines you type, with a deposit-and-installments schedule, due dates and the balance. Record payments as they arrive (bank transfer, card, check, cash) and refunds; each gets a numbered receipt (INV-0001-R1). Payments settle the earliest installment first, and an unpaid installment past its date shows as overdue. Clients read invoices and receipts and get printable copies; editors who aren't the planner, viewers and vendors don't see them. An invoice with payments is voided, not deleted. Overdue and upcoming installments are in the morning email. Online card payment (Stripe Connect) comes later
- **Notices**: confirmations fade after a few seconds (paused while hovered or focused); errors stay until dismissed
- **Dashboard**: countdown to the wedding date, a getting-started list for new weddings, totals for every section, pending invitations. In a planner's client wedding, a **Wedding progress** strip shows four milestones, each not started, in progress or done, until the wedding day: vendors booked (every vendor not declined is booked), decisions made (every decision approved), vendor payments (nothing still owed), and final details (every guest has answered and the event-day schedule has items). The couple and the planner see the same strip
- **Budget**: total budget, expenses, spending per category, spent/remaining with an over-budget warning
- **Guests**: RSVP status (changed from a picker on each row), dietary needs, plus-ones, filter by RSVP, edit
- **Vendors**: contact details, booking status (changed from a picker on each row), notes, filter by status, edit
- **Checklist**: tasks with categories and due dates, overdue highlighting, progress, example tasks. On a task's edit page, **Waits for** picks the tasks that must be done first: the task shows "Waiting on: …" and cannot be ticked until they are (unticking always works). A task can't wait for itself, for a task of another wedding, or in a loop. Checklist and whole-wedding templates keep these links
- **Music**: Spotify search, playlists for six parts of the day, in-page previews
- **Inspiration**: Unsplash search with photographer credit, a saved board
- **Collaboration**: several weddings per user, email invites and share links, owner/editor/client/viewer/vendor roles, leave a wedding
- **Account**: profile, language, change (or, for Google accounts, set) a password
- English, Spanish, French and Brazilian Portuguese everywhere, including validation messages and invite emails
- Light and dark themes, responsive layout, keyboard-visible focus, reduced-motion support

## Getting Started

### Prerequisites

- **Node.js 22.9 or newer.** The scripts use Node's built-in `--env-file-if-exists` flag instead of `dotenv`.
- **PostgreSQL 13 or newer** (local, or a hosted provider that gives you a connection string)

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Copy `.env.example` to `.env` (it is gitignored, so never commit it) and fill it in:

```bash
cp .env.example .env
```

| Variable                   | Required      | Purpose                                                                                                                                                      |
| -------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DB_URL`                   | Yes           | PostgreSQL connection string: `postgresql://user:pass@host:port/db`                                                                                          |
| `SESSION_SECRET`           | Yes           | At least 32 random characters; signs the session cookie. The server refuses to start without it                                                              |
| `APP_URL`                  | In production | Public base URL, e.g. `https://planner.example.com`. Used in invite links and Google sign-in                                                                 |
| `NODE_ENV`                 | No            | `development` or `production` (defaults to `production`)                                                                                                     |
| `PORT`                     | No            | Port the server listens on (defaults to `3000`)                                                                                                              |
| `FROM_EMAIL`               | No            | Sender address for every email the app sends (default `noreply@localhost`)                                                                                   |
| `APP_TIME_ZONE`            | No            | IANA time zone for day-based rules such as overdue payments, e.g. `America/New_York` (default `UTC`)                                                         |
| `ENABLE_SQL_LOGGING`       | No            | `true` logs every query with timing. Only takes effect when `NODE_ENV=development`                                                                           |
| `DB_CA`                    | No            | Your database provider's CA certificate (PEM text; `\n` sequences are converted to newlines)                                                                 |
| `DB_SSL_INSECURE`          | No            | `true` keeps TLS encryption but skips certificate verification                                                                                               |
| `DB_SSL_DISABLE`           | No            | `true` connects without TLS, for a local database. Refused when `NODE_ENV=production`                                                                        |
| `GOOGLE_CLIENT_ID`         | No            | Enables "Continue with Google" (with `GOOGLE_CLIENT_SECRET`)                                                                                                 |
| `GOOGLE_CLIENT_SECRET`     | No            | See above                                                                                                                                                    |
| `SPOTIFY_CLIENT_ID`        | No            | Enables music search (with `SPOTIFY_CLIENT_SECRET`)                                                                                                          |
| `SPOTIFY_CLIENT_SECRET`    | No            | See above                                                                                                                                                    |
| `UNSPLASH_ACCESS_KEY`      | No            | Enables inspiration photo search                                                                                                                             |
| `SMTP_HOST`                | No            | Enables all emails (invites, reminders, event emails). Also `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `FROM_EMAIL`                               |
| `STRIPE_SECRET_KEY`        | No            | Turns on planner billing, with `STRIPE_WEBHOOK_SECRET` and the six `STRIPE_PRICE_*` ids (see Billing)                                                        |
| `STRIPE_WEBHOOK_SECRET`    | No            | Signing secret of the `/billing/webhook` endpoint in Stripe                                                                                                  |
| `STRIPE_PRICE_*`           | No            | `STRIPE_PRICE_{SOLO,PROFESSIONAL,AGENCY}_{MONTH,YEAR}`: the Stripe price id of each plan and period                                                          |
| `STRIPE_COUPON_{40,30,20}` | No            | Stripe coupons (percent off, duration forever) for the founding tiers                                                                                        |
| `LEGAL_BUSINESS_NAME`      | No            | The business named in the Terms and Privacy pages (placeholder `[Business name]` until set)                                                                  |
| `LEGAL_CONTACT_EMAIL`      | No            | The contact address on those pages (placeholder `[Contact email]` until set to a valid email; production warns at startup while any of the three is missing) |
| `LEGAL_JURISDICTION`       | No            | The governing law in the Terms, e.g. `Oregon, USA` (placeholder `[State/Country]` until set)                                                                 |

Generate a session secret with:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**TLS behavior** (see `src/models/db.js`): connections are strict by default. If you hit certificate errors, prefer setting `DB_CA` to your provider's CA. Use `DB_SSL_INSECURE=true` only for troubleshooting, and `DB_SSL_DISABLE=true` only for a database on your own machine.

**Optional services:** every optional integration degrades gracefully. Without Spotify or Unsplash keys, Music and Inspiration are left out of the navigation and dashboard, and their pages (still reachable by URL) explain that search is off; without SMTP, invites are still created and the owner copies the link from the Settings page, event emails are skipped and the invoice page suggests printing instead; without Google keys the Google button is hidden.

**Google sign-in:** in the Google Cloud console, add `<APP_URL>/auth/google/callback` as an authorized redirect URI.

### 3. Create the database schema

```bash
npm run migrate
```

This applies every file in `src/db/migrations/` that has not run yet (tracked in `schema_migrations`), each in its own transaction. It is safe to run on every deploy.

### 4. Run the app

```bash
npm run dev     # development: nodemon, loads .env, restarts on changes
npm start       # production: node server.js (loads .env if present)
```

When it starts correctly you should see `Database connection successful` followed by `Server is running at http://127.0.0.1:3000`. If the database cannot be reached the server exits instead of starting.

## Upgrading from version 1 (the JSON API)

Version 2 replaces the JSON API and static HTML pages with server-rendered pages. Existing data is kept.

1. **Environment:** replace `DB_HOST`/`DB_PORT`/`DB_NAME`/`DB_USER`/`DB_PASSWORD` with a single `DB_URL`. Set `SESSION_SECRET` (32+ characters) and, in production, `APP_URL`. `JWT_SECRET`, `JWT_EXPIRES_IN`, `BCRYPT_ROUNDS`, `CORS_ORIGIN` and `RATE_LIMIT_*` are no longer used.
2. **Database:** run `npm run migrate`. Migration `007` adds the `session` table and foreign keys from every feature table to `weddings` (added `NOT VALID`, so existing rows are not checked and the migration cannot fail on old orphaned data).
3. **Google sign-in:** the callback moved from `/api/v1/auth/google/callback` to `/auth/google/callback`. Update the redirect URI in the Google Cloud console.
4. **Passwords:** existing bcrypt hashes keep working. Each user's hash is upgraded to scrypt the next time they sign in.
5. **Logins:** everyone signs in once after the upgrade (JWTs in the browser's `localStorage` are no longer used).
6. **Old invite links** (`/invite.html?token=...`) no longer open directly. Paste them into "Join a wedding" (Settings, or the welcome page); the token is extracted from either link format.

## Routes

All `POST` routes require the session's CSRF token (see Security Notes).

| Method | Path                                                           | Access                             | Description                                                                                                                       |
| ------ | -------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/`                                                            | Public                             | Landing page when signed out; dashboard when signed in                                                                            |
| GET    | `/terms`, `/privacy`                                           | Public                             | Terms of service and privacy policy (business details from the `LEGAL_*` settings)                                                |
| GET    | `/robots.txt`                                                  | Public                             | Lets crawlers in, blocks only the billing webhook, names the sitemap                                                              |
| GET    | `/sitemap.xml`                                                 | Public                             | The pages meant for search results (`/`, and `/privacy`, `/terms` once not drafts) at `APP_URL`                                   |
| POST   | `/checklist/template`, `/schedule/template`                    | Editor                             | Save the list as one of your templates (same name replaces)                                                                       |
| POST   | `/checklist/from-template`, `/schedule/from-template`          | Editor                             | Add one of your templates to the active wedding                                                                                   |
| GET    | `/templates`                                                   | Account                            | Your templates                                                                                                                    |
| POST   | `/templates/:id/rename`, `/templates/:id/delete`               | Account                            | Rename / delete one of your templates                                                                                             |
| POST   | `/templates/wedding`, `/templates/:id/apply`                   | Editor                             | Save the active wedding as a whole-wedding template / add one to it                                                               |
| POST   | `/templates/:id/default`                                       | Planner                            | Make a whole-wedding template the default for new client weddings (`default=on`/`off`)                                            |
| GET    | `/fields`                                                      | Member                             | The wedding's custom fields                                                                                                       |
| POST   | `/fields`, `/fields/:id/delete`                                | Editor                             | Add a custom field / delete one with its values                                                                                   |
| POST   | `/settings/reminders`                                          | Account                            | Daily summary email on or off                                                                                                     |
| POST   | `/settings/notifications`                                      | Account                            | Which event emails arrive (new inquiry, RSVP, answered decision)                                                                  |
| GET    | `/reminders/unsubscribe?u=&t=`                                 | Public (signed link)               | Asks to confirm unsubscribing                                                                                                     |
| POST   | `/reminders/unsubscribe?u=&t=`                                 | Public (signed link)               | Unsubscribes (also mail clients' one-click; no CSRF token)                                                                        |
| GET    | `/offline`                                                     | Public                             | Shown by the service worker when a page isn't saved for offline                                                                   |
| GET    | `/start`                                                       | Public                             | "Start now": choose planner or couple                                                                                             |
| GET    | `/register?as=planner\|couple`                                 | Public                             | Sign-up form for a planner or a couple                                                                                            |
| GET    | `/login`, `/register`                                          | Public                             | Sign-in and sign-up forms                                                                                                         |
| POST   | `/login`, `/register`                                          | Public                             | Sign in / create an account and its first wedding (from a trial: the trial becomes the account)                                   |
| GET    | `/try`                                                         | Public                             | The playground: what a trial is                                                                                                   |
| POST   | `/try`                                                         | Public (10/hour/IP)                | Start a private trial wedding with examples; trials idle for 24 h are deleted                                                     |
| POST   | `/logout`                                                      | Public                             | Sign out (new session id)                                                                                                         |
| GET    | `/auth/google`, `/auth/google/callback`                        | Public                             | Google sign-in round trip                                                                                                         |
| POST   | `/language`                                                    | Public                             | Change the page language                                                                                                          |
| GET    | `/invite/:token`                                               | Public                             | Invite page (offers sign-in when needed)                                                                                          |
| GET    | `/rsvp/:token`                                                 | Public (private link)              | A guest's own RSVP page: the wedding, their name and their answer                                                                 |
| POST   | `/rsvp/:token`                                                 | Public (private link)              | Save the guest's answer (rate-limited; refused after the closing date)                                                            |
| GET    | `/inquire/:key`                                                | Public (planner's link)            | A planner's inquiry form (only while it is on), or the thank-you after sending                                                    |
| POST   | `/inquire/:key`                                                | Public (planner's link)            | Send an inquiry: it becomes one of the planner's leads (rate-limited, 50 a day per planner; a repeat within a minute is one lead) |
| GET    | `/w/:slug`                                                     | Public                             | A wedding's published website (404 until published)                                                                               |
| POST   | `/invite/:token/accept`, `/decline`                            | Login                              | Accept or decline an invite                                                                                                       |
| GET    | `/welcome`                                                     | Login                              | Create or join a wedding (users without one)                                                                                      |
| POST   | `/weddings`                                                    | Login                              | Create another wedding                                                                                                            |
| POST   | `/wedding/switch`                                              | Login                              | Change the active wedding (membership checked)                                                                                    |
| POST   | `/invites/join`                                                | Login                              | Open an invite from a pasted link                                                                                                 |
| GET    | `/`                                                            | Member                             | Dashboard                                                                                                                         |
| POST   | `/wedding/date`                                                | Owner                              | Set or clear the wedding date                                                                                                     |
| GET    | `/budget`                                                      | Member                             | Budget (`?category=` filter)                                                                                                      |
| GET    | `/budget/what-if`                                              | Member                             | Try plans, guests and a cost per guest; see the total (saves nothing)                                                             |
| POST   | `/budget/what-if`                                              | Editor                             | Keep the tried category plans                                                                                                     |
| POST   | `/budget/limit`, `/budget/expenses`                            | Editor                             | Set the total / add an expense                                                                                                    |
| POST   | `/budget/expenses/:id/delete`                                  | Editor                             | Delete an expense                                                                                                                 |
| POST   | `/budget/categories`, `/budget/categories/suggested`           | Editor                             | Add a category / bring the suggested ones back                                                                                    |
| POST   | `/budget/categories/:id/plan`, `/budget/categories/:id/delete` | Editor                             | Set a planned amount / delete a category (expenses move to Other)                                                                 |
| GET    | `/checklist`                                                   | Member                             | Checklist (`?status=` and `?category=` filters)                                                                                   |
| POST   | `/checklist`, `/checklist/examples`                            | Editor                             | Add a task / add the example tasks                                                                                                |
| GET    | `/checklist/:id/edit`                                          | Editor                             | Edit form                                                                                                                         |
| POST   | `/checklist/:id/edit`, `/toggle`, `/delete`                    | Editor                             | Save / mark done or not / delete                                                                                                  |
| GET    | `/guests`                                                      | Member                             | Guest list (`?rsvp=` filter)                                                                                                      |
| POST   | `/guests`                                                      | Editor                             | Add a guest                                                                                                                       |
| POST   | `/guests/rsvp-links`, `/guests/:id/rsvp-link`                  | Editor                             | Create RSVP links for guests without one / replace one guest's link                                                               |
| POST   | `/guests/rsvp-settings`                                        | Editor                             | The date RSVP answers close                                                                                                       |
| POST   | `/guests/import`, `/guests/import/confirm`                     | Editor                             | Preview a pasted guest list / add its new guests (checked again on the server)                                                    |
| GET    | `/guests/:id/edit`                                             | Editor                             | Edit form                                                                                                                         |
| POST   | `/guests/:id/edit`, `/rsvp`, `/delete`                         | Editor                             | Save / set the RSVP status / delete                                                                                               |
| GET    | `/vendors`                                                     | Member                             | Vendors (`?status=` filter)                                                                                                       |
| POST   | `/vendors`                                                     | Editor                             | Add a vendor                                                                                                                      |
| GET    | `/vendors/:id/edit`                                            | Editor                             | Edit form                                                                                                                         |
| POST   | `/vendors/:id/edit`, `/status`, `/delete`                      | Editor                             | Save / set the booking status / delete (becoming Booked adds its standard checklist tasks)                                        |
| GET    | `/vendors/:id`                                                 | Member                             | The vendor's contract and payments                                                                                                |
| GET    | `/vendors/:id/contract`                                        | Editor                             | Contract form                                                                                                                     |
| POST   | `/vendors/:id/contract`, `/vendors/:id/payments`               | Editor                             | Save (or clear) the contract / add a payment                                                                                      |
| GET    | `/payments/:id/edit`                                           | Editor                             | Payment form                                                                                                                      |
| POST   | `/payments/:id/edit`, `/paid`, `/delete`                       | Editor                             | Save / mark paid (`paid=1`) or unpaid (`paid=0`) / delete                                                                         |
| GET    | `/music`                                                       | Member                             | DJ page: playlists in order, each with a player; Spotify search with `?q=` when keys are set                                      |
| POST   | `/music/tracks`                                                | Editor                             | Add a search result to a section                                                                                                  |
| POST   | `/music/links`                                                 | Editor                             | Add a song from a pasted Spotify link (title and cover via oEmbed; no keys needed)                                                |
| POST   | `/music/tracks/:id/move`                                       | Editor                             | Move a song up or down in its section                                                                                             |
| POST   | `/music/tracks/:id/delete`                                     | Editor                             | Remove a song                                                                                                                     |
| POST   | `/music/sections/:slug/clear`                                  | Editor                             | Empty one section                                                                                                                 |
| GET    | `/inspiration`                                                 | Member                             | Board, and Unsplash search with `?q=`                                                                                             |
| POST   | `/inspiration`, `/inspiration/clear`                           | Editor                             | Save a search result / empty the board                                                                                            |
| POST   | `/inspiration/:id/delete`                                      | Editor                             | Remove a photo                                                                                                                    |
| GET    | `/settings`                                                    | Member                             | Wedding, members, invites, profile, password                                                                                      |
| POST   | `/settings/profile`, `/password`, `/leave`                     | Member                             | Save profile / change password / leave the wedding                                                                                |
| POST   | `/settings/wedding`                                            | Owner                              | Rename, change date                                                                                                               |
| POST   | `/settings/wedding/delete`                                     | Owner                              | Delete the wedding for everyone after typing its name; kept if it has invoices or logged time                                     |
| GET    | `/billing`                                                     | Planner (also after the plan ends) | Trial or plan, founding discount, plans to subscribe to                                                                           |
| POST   | `/billing/checkout`                                            | Planner (not a trial account)      | Start Stripe Checkout for a plan and period                                                                                       |
| POST   | `/billing/portal`                                              | Planner                            | Open Stripe's customer portal (change plan, card, invoices, cancel)                                                               |
| POST   | `/billing/webhook`                                             | Public (Stripe signature)          | Subscription changes from Stripe; no CSRF token                                                                                   |
| GET    | `/planner`                                                     | Planner                            | All weddings with deadlines, decisions and budgets                                                                                |
| POST   | `/planner/weddings`                                            | Planner                            | Add a client wedding (first one claims a founding spot)                                                                           |
| POST   | `/planner/weddings/:id/open`                                   | Planner                            | Make a wedding active and open its dashboard                                                                                      |
| GET    | `/activity`                                                    | Member                             | Who changed what in the wedding, newest first (`?before=` for older)                                                              |
| GET    | `/business`                                                    | Planner (Professional, Agency)     | Your revenue, pipeline, workload and weddings at risk (read-only; Solo goes to `/billing`)                                        |
| GET    | `/time`                                                        | Planner                            | Your hours per client wedding (`?wedding=`, `?month=YYYY-MM` or `all`), with totals to bill                                       |
| POST   | `/time`, `/time/:id/delete`, `/time/rates`                     | Planner                            | Log time / delete an entry / set your hourly rate on a wedding                                                                    |
| GET    | `/invoices`, `/invoices/:id`                                   | Planner side + clients             | The wedding's invoices / one invoice (404 for others and in couple weddings)                                                      |
| GET    | `/invoices/:id/print`, `/:id/payments/:pid/receipt`            | Planner side + clients             | Printable invoice / receipt or refund note for one payment                                                                        |
| POST   | `/invoices`, `/invoices/:id/edit`                              | Planner side                       | New invoice (optionally from a package; numbered per planner) / edit it                                                           |
| POST   | `/invoices/:id/lines`, `/installments`, `/payments`            | Planner side                       | Add a line, installment, payment or refund (`/:itemId/delete` removes one)                                                        |
| POST   | `/invoices/:id/void`, `/invoices/:id/delete`                   | Planner side                       | Void (kept on record; refunds still allowed) / delete one with no payments                                                        |
| POST   | `/invoices/:id/send`                                           | Planner side                       | Email the invoice to the wedding's clients (20 per hour)                                                                          |
| POST   | `/library/packages`, `/:id/edit`, `/:id/delete`                | Planner                            | Add, edit or delete a service package (GET `/:id/edit` shows the form)                                                            |
| GET    | `/agency`                                                      | Planner                            | Your planning company: members, seats and (administrator) pending invites, or start one                                           |
| POST   | `/agency`, `/agency/name`                                      | Planner (Agency) / administrator   | Start a company (you become its administrator) / rename it                                                                        |
| POST   | `/agency/invites`, `/agency/invites/:id/delete`                | Company administrator              | Invite a planner by email (while seats are free) / withdraw a pending invite                                                      |
| POST   | `/agency/members/:userId/delete`, `/agency/leave`              | Administrator / planner            | Remove a planner from the company / leave it (always allowed; your records stay yours)                                            |
| GET    | `/agency/join/:token`                                          | Logged in, invite link             | What joining means, then Join (only the invited planner's account can accept)                                                     |
| POST   | `/agency/join/:token/accept`                                   | Logged in, invite link             | Join the company; its Agency plan then covers you                                                                                 |
| GET    | `/leads`, `/leads/:id`                                         | Planner                            | Your leads by stage / one lead, to edit or book                                                                                   |
| POST   | `/leads`, `/leads/:id/edit`, `/leads/:id/stage`                | Planner                            | Add a lead / save it / move it to another stage (never to booked)                                                                 |
| POST   | `/leads/:id/book`, `/leads/:id/delete`                         | Planner                            | Create the client wedding from the lead and open it / delete the lead (its wedding stays)                                         |
| GET    | `/automations`, `/automations/:id`                             | Planner (Professional, Agency)     | Your automations and recent runs / one automation, to edit                                                                        |
| POST   | `/automations`, `/automations/:id/edit`                        | Planner (Professional, Agency)     | Add an automation / save it                                                                                                       |
| POST   | `/automations/:id/toggle`, `/automations/:id/delete`           | Planner (Professional, Agency)     | Turn an automation on or off / delete it (tasks it added stay)                                                                    |
| POST   | `/leads/form`                                                  | Planner                            | Turn your inquiry form on, give it a new link (the old one stops working), or turn it off                                         |
| GET    | `/decisions`                                                   | Member                             | Decisions and their answers                                                                                                       |
| POST   | `/decisions`, `/decisions/:id/edit`, `/reopen`, `/delete`      | Asker                              | Ask, edit, reopen or delete a decision                                                                                            |
| POST   | `/decisions/:id/answer`                                        | Answerer                           | Approve, or request changes with a note                                                                                           |
| GET    | `/website`                                                     | Member                             | The wedding website's address and settings                                                                                        |
| POST   | `/website`                                                     | Editor                             | Save the website (address, text, schedule on or off, published)                                                                   |
| GET    | `/schedule`                                                    | Member                             | Event-day timeline (`?print=1` for the printable version)                                                                         |
| GET    | `/schedule/day`                                                | Member and vendors                 | Day-of mode: setup, event, teardown; next item marked; vendors see own items' details                                             |
| POST   | `/schedule/:id/done`, `/schedule/day/reset`                    | Editor                             | Tick an item off (or back on) / clear every tick (with a confirmation box)                                                        |
| GET    | `/schedule/emergency`                                          | Editor                             | Emergency information form: venue contact, nearest hospital, notes                                                                |
| POST   | `/schedule/emergency`                                          | Editor                             | Save it; shown on day-of mode and the schedule (saved for offline)                                                                |
| POST   | `/schedule`, `/schedule/:id/edit`, `/delete`                   | Editor                             | Add, change or remove a schedule item                                                                                             |
| GET    | `/hotels`                                                      | Member                             | Hotel room blocks and who stays where                                                                                             |
| POST   | `/hotels`, `/hotels/:id/delete`                                | Editor                             | Add / delete a room block (its guests stay on the list)                                                                           |
| POST   | `/hotels/:id/guests`, `/hotels/:id/guests/:guestId/remove`     | Editor                             | Put a guest of this wedding in a block / take them out                                                                            |
| GET    | `/gifts`                                                       | Member                             | Gifts and whether each thank-you note was sent                                                                                    |
| POST   | `/gifts`, `/gifts/:id/thanked`, `/gifts/:id/delete`            | Editor                             | Add a gift / mark its thank-you sent (`thanked=1`) or not (`0`) / delete                                                          |
| GET    | `/seating`                                                     | Member                             | Tables and seated guests (`?group=` filters the not-seated list)                                                                  |
| POST   | `/seating/tables`, `/seating/tables/:id/edit`, `/delete`       | Editor                             | Add, rename/resize or delete a table                                                                                              |
| POST   | `/seating/guests/:id`                                          | Editor                             | Seat a guest at a table (`table_id` empty = unseat)                                                                               |
| POST   | `/settings/appearance`                                         | Account                            | Save your palette (or own colours) and light/dark mode; JSON for `fetch`                                                          |
| POST   | `/settings/layout`                                             | Account                            | Arrange Settings: section order, and each card's section, place and width (fetch after a drag)                                    |
| POST   | `/settings/layout/reset`                                       | Account                            | Put Settings back in its original order                                                                                           |
| GET    | `/settings/navigation`                                         | Account                            | Your menu: hide, rename, move, reorder and pin pages, rename groups, shortcuts                                                    |
| POST   | `/settings/navigation`                                         | Account                            | Save the menu choices (kept on the account, only for you); also removes groups with no pages                                      |
| POST   | `/settings/navigation/reset`                                   | Account                            | Put the menu back as it started                                                                                                   |
| POST   | `/settings/navigation/groups`                                  | Account                            | Add a group of your own (empty until pages are moved in), or bring back a removed group                                           |
| POST   | `/settings/navigation/icons`                                   | Account (signed-up)                | Upload a picture to use as a menu group icon (PNG, JPEG, GIF or WebP; yours only)                                                 |
| GET    | `/settings/navigation/icons/:id`                               | Account (own icons only)           | One of your uploaded icons                                                                                                        |
| POST   | `/settings/navigation/icons/:id/delete`                        | Account (own icons only)           | Delete an uploaded icon; groups using it go back to their usual icon                                                              |
| POST   | `/settings/sidebar`                                            | Account                            | Show or minimize the side menu, remembered on the account                                                                         |
| GET    | `/css/custom/:key.css`                                         | Public                             | Stylesheet for a set of custom colours (immutable)                                                                                |
| GET    | `/colors`                                                      | Member                             | The wedding's colour palette                                                                                                      |
| POST   | `/colors`, `/colors/:id/delete`                                | Editor                             | Add or remove a swatch                                                                                                            |
| POST   | `/colors/app`, `/colors/app/off`                               | Editor                             | Apply the wedding's colours to the app, or stop                                                                                   |
| GET    | `/calendar?month=&wedding=`                                    | Account                            | Month calendar across your weddings                                                                                               |
| POST   | `/calendar/events`                                             | Account                            | Add an event: personal, or an appointment in a wedding you edit                                                                   |
| GET    | `/calendar/events/:id/edit`                                    | Account (your own events)          | Edit a personal event                                                                                                             |
| POST   | `/calendar/events/:id/edit`                                    | Account (your own events)          | Save a personal event                                                                                                             |
| POST   | `/calendar/events/:id/delete`                                  | Account (your own events)          | Delete a personal event                                                                                                           |
| GET    | `/calendar/appointments/:id/edit`                              | Account (editor in its wedding)    | Edit an appointment from the calendar                                                                                             |
| POST   | `/calendar/appointments/:id/edit`                              | Account (editor in its wedding)    | Save it (attendees and vendor are kept)                                                                                           |
| POST   | `/calendar/appointments/:id/delete`                            | Account (editor in its wedding)    | Delete an appointment from the calendar                                                                                           |
| POST   | `/calendar/sync`                                               | Account (not a trial)              | Calendar link: turn on, get a new link, or turn off (keeps the link)                                                              |
| GET    | `/calendar/feed/:token.ics`                                    | Public (the link is the key)       | Your calendar for calendar apps (rate-limited per link)                                                                           |
| GET    | `/search?q=`                                                   | Account                            | Search guests, vendors, tasks, decisions, event-day items                                                                         |
| POST   | `/checklist/wrap-up`                                           | Editor                             | Add the wrap-up tasks (after the wedding)                                                                                         |
| POST   | `/vendors/:id/rating`                                          | Editor                             | Rate a vendor 1-5 with notes                                                                                                      |
| POST   | `/vendors/:id/availability`                                    | Editor                             | Free on the date, holding it until a day, or not                                                                                  |
| POST   | `/vendors/:id/proposals`                                       | Editor or that vendor              | Add a proposal (amount, valid until, one of the vendor's files)                                                                   |
| POST   | `/proposals/:id/status`, `/proposals/:id/delete`               | Editor                             | Mark received / accepted / declined (accepting can set the contract total), or delete                                             |
| GET    | `/vendors/compare?category=…`                                  | Member                             | One kind of vendor side by side: status, availability, quotes                                                                     |
| POST   | `/vendors/:id/invite`                                          | Owner                              | Invite someone as this vendor (personal, email required)                                                                          |
| GET    | `/appointments`                                                | Member, or a vendor (only theirs)  | Appointments, coming up and past                                                                                                  |
| GET    | `/appointments/:id/calendar.ics`                               | Member (vendors: their own)        | The appointment as an .ics file (times in the wedding's zone, sent as UTC)                                                        |
| POST   | `/appointments`, `/appointments/:id/edit`, `/delete`           | Editor                             | Add / save / delete an appointment                                                                                                |
| GET    | `/appointments/:id/edit`                                       | Editor                             | Edit form                                                                                                                         |
| POST   | `/wedding/archive`, `/wedding/unarchive`                       | Owner                              | Archive the wedding or bring it back                                                                                              |
| GET    | `/files?kind=`                                                 | Member                             | The wedding's files                                                                                                               |
| POST   | `/files` (multipart)                                           | Editor                             | Upload a file (CSRF checked after parsing)                                                                                        |
| GET    | `/files/:id`                                                   | Member                             | Download (sandboxed, nosniff)                                                                                                     |
| POST   | `/files/:id/delete`                                            | Editor                             | Delete a file                                                                                                                     |
| GET    | `/library`                                                     | Account                            | Your message templates and questionnaires                                                                                         |
| POST   | `/library/messages`, `/:id/edit`, `/:id/delete`                | Account                            | Add, edit or delete a message template                                                                                            |
| GET    | `/library/messages/:id/use`                                    | Editor                             | The message filled in for the active wedding                                                                                      |
| GET    | `/library/questionnaires/new`, `/:id/edit`                     | Account                            | Questionnaire builder                                                                                                             |
| POST   | `/library/questionnaires`, `/:id/edit`, `/:id/delete`          | Account                            | Save or delete a questionnaire                                                                                                    |
| GET    | `/questionnaires`, `/questionnaires/:id`                       | Member                             | Questionnaires sent to the wedding, and one with its answers                                                                      |
| POST   | `/questionnaires/send`, `/questionnaires/:id/delete`           | Editor                             | Send one of yours to the wedding, or remove it                                                                                    |
| POST   | `/questionnaires/:id/answers`                                  | Answerer                           | Save the couple's answers                                                                                                         |
| GET    | `/layout`                                                      | Member                             | The venue floor plan (`?room=` for another room) and the inventory                                                                |
| POST   | `/layout/room`                                                 | Editor                             | A room's name, size and unit (pieces are moved back inside)                                                                       |
| POST   | `/layout/rooms`, `/layout/rooms/:id/delete`                    | Editor                             | Add a room / delete one (its pieces go to the inventory; one always stays)                                                        |
| POST   | `/layout/tables`, `/layout/tables/all`, `/layout/items`        | Editor                             | Place a seating table / all of them / add a fixture (to a room or the inventory)                                                  |
| POST   | `/layout/items/:id`, `/move`, `/room`, `/delete`               | Editor                             | Edit, move (JSON for `fetch`), put in another room or the inventory, or remove a piece                                            |
| POST   | `/settings/business`                                           | Planner                            | Business name and brand palette                                                                                                   |
| POST   | `/settings/become-planner`                                     | Account                            | Switch a couple account to a planner account                                                                                      |
| POST   | `/settings/handover`                                           | Owner                              | "Bring in your planner" (couples' own weddings)                                                                                   |
| POST   | `/settings/invites`                                            | Owner                              | Create an email invite or a share link                                                                                            |
| POST   | `/settings/invites/:id/delete`                                 | Owner                              | Revoke an invite                                                                                                                  |
| POST   | `/settings/members/:userId/role`, `/delete`                    | Owner                              | Change a member's role / remove them                                                                                              |

**Access levels:** _Account_ = logged in, with or without a wedding (`requireLogin` + `loadOptionalWedding`), so a new planner can use Settings before adding a client. _Planner_ = a planner account (`requirePlanner`; others get a 404). _Member_ = logged in and a member of the active wedding (`requireLogin` + `loadActiveWedding`). _Editor_ = member with the `editor`, `client` or `owner` role (`requireEditor`). _Owner_ = the wedding's owner (`requireOwner`). _Asker_ / _Answerer_ = `requireDecisionRight('ask' | 'answer')`: in a planner wedding the planner side asks and clients answer; in a couple's own wedding owner and editors do both. Viewers see every page read-only; forms they cannot use are not rendered, and the routes refuse them anyway.

**Roles:** `owner` (exactly one per wedding), `editor` (an assistant, or the second partner in a couple's own wedding), `client` (the couple in a planner wedding: edits plans and answers decisions, cannot manage members or settings) `viewer` (read-only) and `vendor` (a vendor invited from their own vendor page by the owner: sees only that vendor's page and files, the event-day schedule with details on their own items, the venue layout read-only and appointments linked to them; can add proposals and files for themselves; never guests, money, tasks, decisions or other vendors, and their weddings stay out of calendar, search and reminders). Every route that loads a wedding refuses vendors unless it is on the `team` chain. The `client` role is only offered in planner weddings, so couples planning on their own never meet planner wording.

Record ids are UUIDs checked by `isUuid` before any query. Every query is also scoped to the active wedding, so an id from another wedding behaves exactly like an unknown id: a 404.

## Project Structure

```
CLAUDE.md                     # Engineering rules for every change (Claude Code loads it automatically)
docs/architecture/            # How each system works, the feature impact matrix and the quality gates
notes/                        # Task tracker, requests and decisions, tester findings, archive
.claude/                      # Claude Code skills and hooks shared by everyone working in the repository
server.js                     # Starts the server (refuses to start without the database)
scripts/migrate.js            # npm run migrate
scripts/check-migrations.js   # npm run check:migrations (shipped migrations never change)
scripts/check-migration-numbers.js # npm run check:migration-numbers (new numbers free and in order)
scripts/build-themes.js       # npm run build:themes (writes public/css/themes.css)
scripts/screenshots.cjs       # Regenerates the landing-page screenshots (Playwright)
src/
  app.js                      # createApp(): config checks, helmet, sessions, middleware order, 404/500
  routes/index.js             # Every route and its access level
  middleware/
    auth.js                   # refreshSessionUser, setCurrentUser, requireLogin, requirePlanner
    wedding.js                # loadActiveWedding, loadOptionalWedding, requireEditor/Owner, requireDecisionRight
    csrf.js                   # CSRF token check for every POST
    i18n.js                   # Picks the language; exposes t() and formatters to views
    rateLimit.js              # Login, registration, password, invite and search limits
  controllers/                # Read input, call validators/models/services, render or redirect. No SQL.
  validators/                 # Pure functions: form body -> { values, data, errors }
  models/                     # All SQL (parameterized), one file per area; db.js owns the pool
  services/                   # Spotify, Unsplash, email, Google sign-in
  utils/                      # Passwords, sessions, flash messages, formatting, view helpers
  i18n/                       # en.js, es.js, fr.js, pt.js (same keys) + translate()
  constants.js                # Option lists stored in the database, founding offer, palettes
  themes.js                   # Colour tokens per palette and mode, custom colours (customTokens), resolveTheme()
  db/
    migrate.js                # Migration runner (used by the script and the tests)
    migrations/               # SQL, applied in file-name order
  views/                      # EJS pages
    partials/                 # head, header, footer, flash, form-errors, shared form fields
    errors/                   # 403, 404, 429 and 500 pages
public/
  css/main.css                # Token-driven stylesheet (layout and components)
  css/themes.css              # Generated from src/themes.js: every palette in light and dark
  images/                     # Landing-page screenshots and logo.svg (favicon)
  js/app.js                   # Progressive enhancement (auto-submit, confirm, copy, mobile nav, live appearance, layout drag)
  js/palette.js               # Wedding colours page: suggests a photo's main colours, in the browser
  sw.js                       # Service worker for the offline event-day pages
tests/
  unit/                       # No database needed
  integration/                # Real app + real PostgreSQL (TEST_DB_URL)
  helpers/app.js              # Test server and a cookie/CSRF-aware client
  helpers/test-db.js          # Refuses to wipe a database that does not look disposable
```

### Architecture

- **Routes** map URLs to middleware chains and controllers, and state each route's access level.
- **Validators** are pure functions. They trim input, check it, and return values to show again plus typed data for the model. Error messages are i18n keys, so they appear in the page's language.
- **Controllers** call validators, models and services, then render a view or redirect (post/redirect/get). They contain no SQL. Express 5 forwards rejected promises to the error handler, so controllers do not need `try/catch` for unexpected errors.
- **Models** own all SQL, always parameterized, and always scoped by `wedding_id`.
- **Services** wrap third-party APIs with timeouts, and turn failures into a `ServiceError` with a reason the page can explain.
- **Views** render data with EJS. Output is escaped with `<%= %>`; `<%- %>` is used only for `include()` and for the helpers in `utils/view-helpers.js`, which escape their own output.

## Database Schema

```
users              (id PK, email UNIQUE, password_hash NULL, google_id UNIQUE, display_name, avatar_url, language,
                    account_type couple|planner, founding_number 1..300 UNIQUE NULL, founding_pct, business_name,
                    theme_palette, theme_mode, brand_palette NULL, ...)
founding_counter   (id TRUE PK, next_number)  -- one row; locked to hand out founding numbers in order
weddings           (id PK, name, wedding_date, created_by FK users, planner_managed)
wedding_members    (id PK, wedding_id FK, user_id FK, role CHECK owner|editor|client|viewer|vendor,
                    vendor_id FK (vendor members only; deleting the vendor removes the member), UNIQUE (wedding_id, user_id))
wedding_invites    (id PK, wedding_id FK, invited_by FK, invited_email NULL, token UNIQUE,
                    role CHECK editor|client|viewer|planner|vendor, vendor_id, expires_at, accepted_at)  -- 'planner' = handover
decisions          (id PK, wedding_id FK, title, details, due_date, status open|approved|changes_requested,
                    comment, created_by, answered_by, answered_at)
schedule_items     (id PK, wedding_id FK, starts_at TIME, ends_at TIME NULL, title, location, vendor_id FK NULL,
                    contact, notes, contingency, done_at NULL, phase setup|event|teardown DEFAULT event)
seating_tables     (id PK, wedding_id FK, name, seats 1..30, sort_order, UNIQUE (wedding_id, name))
budget_limits      (id PK, wedding_id UNIQUE, total)
budget_items       (id PK, wedding_id, name, category, amount)
budget_categories  (id PK, wedding_id, builtin_key | name, planned)   -- category value = key or name
checklist_tasks    (id PK, wedding_id, text, category, due_date, done, sort_order, UNIQUE (wedding_id, text))
guests             (id PK, wedding_id, name, rsvp CHECK, diet, plus_one, group_name, table_id FK NULL)
vendors            (id PK, wedding_id, name, category, phone, email, website, status CHECK, notes,
                    contract_total >= 0 NULL, contract_signed_on, contract_url, contract_includes, contract_cancellation)
users (reminders)  reminder_emails BOOLEAN DEFAULT TRUE, reminders_sent_on DATE
agencies (052)     (id PK, name 1..120, created_by FK users SET NULL, created_at)  -- a planning company (Agency plan)
agency_members     (agency_id FK CASCADE, user_id FK CASCADE UNIQUE, role admin|planner, joined_at)  -- one company per
                    person; exactly one admin (partial unique index)
agency_invites     (id PK, agency_id FK CASCADE, invited_by FK, invited_email, token UNIQUE (32 random bytes),
                    expires_at (7 days), accepted_at NULL)
users (042)        notify_kinds TEXT[] DEFAULT {inquiries,rsvps,decisions}  -- event emails a person wants
email_log (042)    (id PK, kind, user_id FK CASCADE NULL, wedding_id FK CASCADE NULL, ref_id NULL, to_email,
                    status pending|sent|failed, error code NULL, dedupe_key UNIQUE NULL, created_at, sent_at)
templates          (id PK, user_id FK CASCADE, kind checklist|schedule|wedding, name 1..120, items JSONB,
                    UNIQUE (user_id, kind, name))  -- a person's own; never shared with the wedding
users (appearance) theme_colors NULL  -- custom colours key, e.g. a85a73-4f7a59-b8862b-p (see src/themes.js)
weddings (colours) theme_colors NULL  -- set when the wedding's colours are applied to the app
wedding_colors     (id PK, wedding_id FK CASCADE, hex #rrggbb, name NULL, sort_order)
venue_layouts      (wedding_id PK FK CASCADE, width, depth, unit ft|m)   -- no longer read (019 moved it into venue_rooms)
venue_rooms        (id PK, wedding_id FK CASCADE, name NULL = "Main room" for the first, "Room N" after, width, depth, unit ft|m)
layout_items       (id PK, wedding_id FK CASCADE, room_id FK venue_rooms SET NULL (NULL = inventory, sizes in ft), kind, label NULL, table_id UNIQUE FK seating_tables CASCADE NULL,
                    shape rect|round, x, y (centre), width, depth, rotation 0..359)
checklist (013)    priority high|normal|low, assignee_id FK users NULL (shown only while a member)
guests (013)       meal NULL, accessibility NULL
weddings (014)     archived_at NULL   vendors (014) rating 1..5 NULL, review NULL
wedding_files (015) (id PK, wedding_id FK CASCADE, vendor_id FK SET NULL, uploaded_by FK SET NULL, kind, name,
                    content_type, size, note, data BYTEA)  -- lists never select data
message_templates (016) (id PK, user_id FK CASCADE, kind email|follow_up|proposal, name, subject, body, UNIQUE (user_id, kind, name))
questionnaires (016)    (id PK, user_id FK CASCADE, title, intro, questions JSONB)
wedding_questionnaires  (id PK, wedding_id FK CASCADE, title, intro, questions JSONB (a copy), answers JSONB, sent_by, answered_by, answered_at)
vendor_payments    (id PK, wedding_id FK, vendor_id FK CASCADE, label, amount > 0, due_date, paid_on NULL = unpaid, note)
music_tracks       (id PK, wedding_id, section, track_id, track_name, artist_name, artwork_url, UNIQUE (wedding_id, section, track_id))
inspiration_photos (id PK, wedding_id, photo_id, thumb_url, full_url, alt_desc, source_link, UNIQUE (wedding_id, photo_id))
session            (sid PK, sess, expire)  -- connect-pg-simple
schema_migrations  (filename PK, applied_at)
```

Deleting a wedding cascades to its members, invites and (since migration 007) all of its planning data. Deleting a user cascades to their memberships.

## Security Notes

- **SQL:** all queries are parameterized. Route ids are validated as UUIDs first, and every query is scoped to the active wedding.
- **Validation:** server-side on every form (trimmed values, required fields, length limits, email format, real-calendar-date checks, http(s)-only links, money format, option lists). Client-side `required`/`maxlength`/`type` attributes mirror these, but the server never trusts them.
- **Authentication:** passwords are hashed with scrypt (built into Node) with a per-password salt and compared in constant time. Unknown emails are checked against a dummy hash, so response time does not reveal which emails exist. Legacy bcrypt hashes from version 1 are verified and upgraded on the next sign-in.
- **Sessions:** only the session id is in the cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in production). Data lives in the PostgreSQL `session` table. The id is regenerated on sign-in and sign-out, a login expires after 8 hours of inactivity, and the session keeps only `{ id, email, name, avatarUrl, language }`. On every request `refreshSessionUser` re-reads the user and `loadActiveWedding` re-checks membership, so removing someone or deleting an account takes effect immediately.
- **Authorization:** roles are checked on the server for every change (`requireEditor`, `requireOwner`). Nobody can be made owner, the owner's own role cannot be changed, and only owners can see invite tokens.
- **Invites:** email invites are single use and only work for the account with the invited email. Share links are reusable until they expire (7 days). Accepting is one transaction, so an invite cannot be used twice at the same moment. Invite links use `APP_URL`, never the request's `Host` header.
- **CSRF:** every POST must carry the session's random token (hidden `_csrf` field from `partials/csrf-field.ejs`), compared in constant time. A missing or wrong token gets a 403 page. **Every new form must include that partial.**
- **Google sign-in:** Passport's `state` parameter blocks login CSRF, and an existing account is only linked when Google reports the email as verified.
- **Security headers:** `helmet` sets a Content-Security-Policy that allows only this site's scripts and styles, plus the exact third-party hosts in use (Google Fonts, Spotify artwork and embeds, Unsplash images). **Views must not use inline `<script>`, inline event handlers or `style=""` attributes**; the integration tests check every page for this.
- **Third-party data:** the forms that save songs and photos send only an id. The server looks the details up from Spotify or Unsplash and accepts image URLs only on their expected hosts, so a forged form cannot store arbitrary URLs. API keys never reach the browser.
- **Uploads:** the file type comes from the file's first bytes (no HTML or SVG). Downloads send the stored type with `nosniff`, `Content-Security-Policy: sandbox` and `inline` only for images and PDFs. Multipart forms are parsed only on `/files` after the login and editor checks, then their CSRF token is checked (`middleware/upload.js`); the global CSRF check refuses any other multipart POST.
- **Payments:** every payment query is scoped by `wedding_id`; adding a payment checks the vendor's wedding in the same statement, so a forged vendor or payment id from another wedding changes nothing (404). Contract links must be `https://`, are shown as escaped links that open in a new tab with `rel="noopener noreferrer"`, and are never fetched by the server.
- **Founding numbers:** handed out inside the transaction that creates a planner's first planner wedding (or accepts a handover). The single `founding_counter` row is locked with `SELECT … FOR UPDATE`, so concurrent claims take turns; `users.founding_number` is `UNIQUE` and limited to 1–300 by the database (new numbers stop at 100, `FOUNDING_SPOTS`; earlier numbers above it stay valid) as the final guard. The discount is stored in `users.founding_pct` when the number is claimed, so numbers handed out before the 40/30/20 tiers keep their 40%. Tests run five simultaneous claims for the last spot.
- **Handover:** only the owner of a couple's own wedding can create one (after an explicit confirmation), only a planner account can accept it, the inviter cannot accept their own, and accepting is one transaction that keeps exactly one owner.
- **Open redirects:** `return_to` values and post-login destinations must be same-site paths (`isLocalPath`).
- **Rate limiting:** failed logins (10 per 15 minutes per IP), registrations (10 per hour), wrong current passwords (10 per 15 minutes), invites (20 per hour) and searches (60 per 15 minutes). Counters are kept in server memory, so they reset on restart and are not shared between instances.
- **Errors:** users see a generic, translated page; details go to the server log only. Form bodies are limited to 20 KB.
- **Not yet implemented:** password reset by email, email verification for password accounts, and account lockout per email (limits are per IP).

## Reminder emails

- `npm run reminders` (`scripts/send-reminders.js`) sends today's summaries and exits. Run it once a day from a scheduler. On Render: **New → Cron Job**, same repository and environment variables as the web service, build command `npm install`, command `npm run reminders`, schedule e.g. `30 12 * * *`. Render's schedule is in UTC and doesn't follow daylight saving: 12:30 UTC is 7:30 in New York in winter and 8:30 in summer. Cron Jobs are a paid Render instance type. Put the shared variables in a Render **Environment Group** used by both services, so `SESSION_SECRET` and `APP_URL` can't drift apart; the job refuses to run without them. It exits with an error only when nothing could be sent, not when one address is refused.
- It needs `DB_URL`, `SESSION_SECRET` (signs the unsubscribe links: use the same value as the web service), `APP_URL`, `APP_TIME_ZONE` and the `SMTP_*`/`FROM_EMAIL` settings. Without SMTP it logs that email isn't configured and sends nothing.
- Each person gets at most one email per day in `APP_TIME_ZONE` (`users.reminders_sent_on`); running it twice sends nothing new. A failure for one person is logged and retried the next day, and doesn't stop the others.
- The same run then sends the trial-ending notice to planners whose trial ends within 3 days (once per trial; `email_log.dedupe_key`).
- `users.reminder_emails` (default on) is the switch in Settings. Unsubscribe links carry `HMAC-SHA256(SESSION_SECRET, user id)`; changing `SESSION_SECRET` invalidates old links (people can still switch off in Settings).

## Offline event day

- `public/sw.js` is a service worker, registered by `public/js/app.js` on signed-in pages only. It caches static files, and the event-day pages network-first: `/schedule` (with any query), `/layout`, `/vendors`, `/vendors/<id>` and `/offline`. Other pages are network-only and fall back to `/offline`. It only stores successful same-origin GETs, never a redirect to `/login`.
- The schedule page asks the worker to save the event-day pages on every online visit, and when someone taps "Save for offline".
- Each page carries `data-wedding`. When the active wedding changes, `app.js` asks the worker to drop the saved pages, so an offline copy is never another couple's day.
- After sign-out, the sign-in page removes the saved pages and the worker (`data-signed-out`, handled in `app.js`). Not with `Clear-Site-Data`: browsers can hold the redirect while they clear their cache. Signed-in responses (a member's preview of the wedding website included) are `Cache-Control: private, no-store`, so Back after sign-out shows nothing private. The cleanup runs when the sign-in page loads online with JavaScript on; a device that signs out offline, or with JavaScript off, keeps its saved pages until the worker sees a different wedding (for example the next sign-in as someone else) or the browser's site data is cleared.
- Bump `VERSION` in `sw.js` when what is cached changes meaning; old caches are deleted on activation.
- Day-of ticks made offline (or on a saved copy) are kept in `localStorage`, one queue per wedding (`public/js/tick-queue.js`), shown as "Waiting to send", and posted to `/schedule/:id/done` from any signed-in page of that wedding once there is a connection, with a fresh form token. The route sets a state, so a repeated tick is harmless. Sign-out clears unsent ticks. Without JavaScript, ticking still needs a connection.

## Money rules (contracts and payments)

All money figures come from `src/models/payments.js`, so the vendor page, budget, dashboards and planner cards always agree:

- **Booked** vendors count in full: committed = the larger of the contract total and the sum of its payments.
- **Researching / Contacted** vendors count nothing; a contract total is shown as a quote.
- **Declined** vendors count only payments already paid (as both committed and paid).
- Each vendor is worked out on its own, then summed: still owed = committed − paid, never below zero per vendor, so overpaying one vendor never hides money owed to another. Ordinary budget expenses count as committed and paid.
- Contracts count in the budget category mapped from the vendor's category (`VENDOR_BUDGET_CATEGORY` in `constants.js`).
- "Today" (overdue, due within 30 days, the date "Mark paid" records) is `weddingToday()` in the wedding's own zone on its pages, and `todayIso()` in `APP_TIME_ZONE` across weddings.

## Planners and the founding offer

- A planner signs up at `/start` → "I'm a wedding planner" (or `/register?as=planner`, or Google with the same choice), or switches an existing couple account in Settings. Planner accounts start without a wedding and land on `/planner`.
- The first client wedding a planner adds, or the first handover they accept, claims the next founding number while any of the 100 remain. Numbers 1-20 get 40% off for life, 21-50 30%, 51-100 20% (`FOUNDING_TIERS`). The landing page, `/start` and the planner dashboard show how many are left; when they are gone the landing page says the offer has ended.

## Billing (Stripe)

- Planners pay; couples never do. Plans (`PLANS`, `PLAN_PRICES_USD` in `constants.js`): Solo $19/month, Professional $39, Agency $79, or 10× the monthly price per year. Professional and Agency add the lead pipeline, inquiry form and business view (`PLAN_FEATURES`). Agency adds a planning company (`/agency`): its administrator's subscription covers up to 5 planners (`AGENCY_SEATS`), with no extra Stripe price; shared client weddings and team workload are still to come (CLD-018).
- A new planner gets a 14-day trial with Professional features (`users.trial_ends_at`, set by a database trigger whenever an account becomes a planner; planners from before billing got 14 days from the migration).
- After the trial, or when a subscription is cancelled or unpaid, planner features become **read-only**: planner pages still open, changes go to `/billing`, and in planner weddings the planner acts as a viewer. The couple (clients) keeps full use of the wedding, and nothing is deleted. A failed payment (`past_due`) keeps writing open while Stripe retries.
- Subscribing goes through Stripe Checkout (with the founding coupon applied); changing plan, the card, invoices and cancelling go through Stripe's customer portal. Stripe tells the app about changes through the signed webhook `/billing/webhook`; each event is applied once and never over a newer one.
- Without the Stripe settings, billing is off and nobody is limited.

**Setting up Stripe:** create three products with a monthly and a yearly price each, three coupons (40%, 30%, 20%, duration "forever"), and a webhook endpoint `<APP_URL>/billing/webhook` sending `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`. In the customer portal settings, allow switching between the six prices and cancelling. Put the ids and secrets in the environment (table above).

## Themes

- Palettes are defined once, with every colour token for light and dark, in `src/themes.js`. After changing it, run `npm run build:themes` to regenerate `public/css/themes.css`; a unit test fails if the file is out of date, and another checks WCAG AA contrast for every palette and mode.
- **Custom colours** are stored as a key (`a85a73-4f7a59-b8862b-p`: main, second and accent colours, then the background: `n` neutral or a tint of `p`, `s` or `a`). `customTokens()` keeps each colour's hue and moves only its lightness, as far as WCAG AA needs in each mode; a unit test runs awkward inputs (yellow, white, black, pure blue) through every contrast pair. `GET /css/custom/<key>.css` serves the result, so pages never need inline styles.
- `resolveTheme()` picks a page's palette: inside a wedding whose colours are applied to the app, those; inside a planner wedding whose owner set a brand palette, that palette; otherwise the person's own palette or colours. Light/dark/automatic is always personal. Unknown stored values fall back to Rose and automatic.

## Landing-page screenshots

Start the app against a throwaway database, then run `BASE_URL=http://localhost:3000 node scripts/screenshots.cjs`. It signs up a demo planner, fills in demo weddings through the real forms and writes the five JPEGs in `public/images/`.

## Testing

```bash
npm test          # unit tests always; integration tests when TEST_DB_URL is set
npm run lint      # ESLint
npm run format    # Prettier (write); npm run format:check to verify
npm run check     # lint, format check, shipped-migration check and tests, as CI runs them
```

Integration tests start the real app on a random port against a real database. Point `TEST_DB_URL` at an **empty database you do not care about**: each test file drops and recreates its `public` schema.

```bash
createdb forever_planner_test
TEST_DB_URL=postgresql://localhost/forever_planner_test npm test
```

The harness refuses a `TEST_DB_URL` whose database name does not contain `test` (set `TEST_DB_DISPOSABLE=true` only for a database you created to throw away) or that equals `DB_URL`. Add `TEST_DB_SSL_DISABLE=false` if your test database requires TLS. Spotify and Unsplash are faked in the tests, so no keys or network access are needed. GitHub Actions runs lint, formatting, the shipped-migration check, the full test suite against PostgreSQL 16, and `npm audit` on every push and pull request. What each check enforces is in [quality-gates.md](docs/architecture/quality-gates.md).

## Known Issues

1. **Legacy columns:** the feature tables still have the `user_id` columns from before weddings were shared. Nothing reads them; drop them in a future migration once every deployment has run migration 000.
2. **Migration history:** `000_Merged_1-6.sql` duplicates `001`–`006` (written to repair a partially migrated database). Both sets are idempotent and a fresh database applies all of them cleanly, but the history is harder to read than it should be.
3. **Unvalidated foreign keys:** migration 007 adds its foreign keys `NOT VALID`. After checking for orphaned rows, run `ALTER TABLE <table> VALIDATE CONSTRAINT fk_<table>_wedding;` for each feature table.
4. **Currency:** amounts are shown in US dollars regardless of language.
5. **Rate limits are per process** (see Security Notes).

## Manual Verification Checklist

Automated tests cover behavior. Before considering a UI change done, also check:

- `npm run dev` boots and logs `Database connection successful`
- Every page renders without console errors or CSP violations (browser dev tools)
- Layout works at phone (390px) and desktop widths, in light and dark mode
- Keyboard-only navigation works with visible focus, including the mobile menu (Escape closes it)
- The page works with JavaScript disabled (selects show their submit buttons)
- Date and time fields: the calendar or clock button opens the app's picker; on a phone a tap anywhere in the field opens it; with a mouse a click starts typing at the first part
- Spanish pages have no English left over (switch with the language menu in the footer)

## Contributing

- Small, focused commits with imperative messages (e.g. `Add vendor notes field`).
- Follow [`CLAUDE.md`](CLAUDE.md) (rules for every change) and the [architecture documentation](docs/architecture/README.md) (how each system works, with a [feature impact matrix](docs/architecture/feature-impact-matrix.md)): ESM with `.js` extensions on relative imports, 4-space indentation, JSDoc on exported models, validators, services and utilities, parameterized SQL scoped by `wedding_id`, translations for every user-facing string.
- Schema changes go in a new numbered file in `src/db/migrations/`, written to be safe to run more than once. Never edit a migration that has already shipped.
- `npm run check` must pass.

## License

Proprietary — All rights reserved. See [`LICENSE`](LICENSE) for the applicable notice.

## Ownership and commercial licensing

Forever Planner is proprietary software. Copyright (c) 2026 Timothy Antonio
Whitehead. All rights reserved, except where a separate written agreement
expressly provides otherwise. No rights to use, copy,
modify, distribute, sublicense, or create derivative works are granted by
access to this repository.

Businesses and other customers may obtain permission to use Forever Planner
under a separate written commercial license. License scope, fees, term, users,
permitted use, support, hosting, data handling, and termination are governed
by that agreement. Contact the copyright owner for commercial licensing
inquiries.
