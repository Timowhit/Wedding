/** Account kinds. Planners run client weddings; couples plan their own (and are planners' clients). */
const ACCOUNT_TYPES = Object.freeze(['couple', 'planner']);

/**
 * The founding offer, in tiers by founding number: each tier keeps its discount for life (also
 * after cancelling and coming back). FOUNDING_SPOTS is the last number handed out.
 */
const FOUNDING_TIERS = Object.freeze([
    Object.freeze({ upTo: 20, pct: 40 }),
    Object.freeze({ upTo: 50, pct: 30 }),
    Object.freeze({ upTo: 100, pct: 20 })
]);
const FOUNDING_SPOTS = FOUNDING_TIERS.at(-1).upTo;
const FOUNDING_DISCOUNT_PCT = FOUNDING_TIERS[0].pct; // the best discount, for headlines

/** Planner plans and billing periods (users.plan / users.billing_interval, Stripe price ids per pair). */
const PLANS = Object.freeze(['solo', 'professional', 'agency']);
const BILLING_INTERVALS = Object.freeze(['month', 'year']);
// Shown prices in USD; the Stripe prices are what is charged, so keep the two the same.
const PLAN_PRICES_USD = Object.freeze({
    solo: Object.freeze({ month: 19, year: 190 }),
    professional: Object.freeze({ month: 39, year: 390 }),
    agency: Object.freeze({ month: 79, year: 790 })
});
/** Days of full (Professional) access a new planner gets before subscribing. */
const TRIAL_DAYS = 14;
/**
 * Founding Planner Program (CLD-105, owner decisions 2026-12-22 and 2026-12-23): a founding
 * planner's first Professional subscription starts with this many free days, given by Stripe
 * Checkout (subscription_data.trial_period_days). The app's own TRIAL_DAYS trial is unchanged.
 */
const FOUNDING_TRIAL_DAYS = 30;
/** Longest feedback message a founding planner can send (CLD-105). */
const FEEDBACK_MESSAGE_MAX = 4000;
/** Features that need more than Solo: feature -> plans that include it (a trial counts as Professional). */
const PLAN_FEATURES = Object.freeze({
    leads: Object.freeze(['professional', 'agency']),
    business: Object.freeze(['professional', 'agency']),
    // A planning company with several planner accounts (CLD-018); its planners are covered by
    // the administrator's Agency subscription (planAccess).
    team: Object.freeze(['agency']),
    // A planner's own workflow rules (REQ-090, owner decision W-A of 2026-12-09).
    automations: Object.freeze(['professional', 'agency']),
    // Invoices and client payments (CLD-056, owner decision 2026-12-07), like leads.
    invoices: Object.freeze(['professional', 'agency'])
});
/** Planners one Agency subscription covers, the administrator included (owner decision 2026-12-08). */
const AGENCY_SEATS = 5;
/** Roles inside a planning company (agency_members.role); compare with AGENCY_ROLE_RANK. */
const AGENCY_ROLE_RANK = Object.freeze({ planner: 1, admin: 2 });
/** Longest company name (also a CHECK in migration 052). */
const AGENCY_NAME_MAX = 120;
/** Random bytes in a company invite token (base64url), like an RSVP link. */
const AGENCY_INVITE_TOKEN_BYTES = 32;
/** Stripe subscription statuses that keep planner features writable (past_due while Stripe retries). */
const WRITABLE_SUBSCRIPTION_STATUSES = Object.freeze(['active', 'trialing', 'past_due']);
/** Stripe subscription statuses that are final: a new subscription may replace one of these. */
const ENDED_SUBSCRIPTION_STATUSES = Object.freeze(['canceled', 'incomplete_expired']);

/** Colour themes. Values are stored in users.theme_palette and theme_mode. */
const PALETTES = Object.freeze(['rose', 'sage', 'navy']);
// Palettes offered before 2026-12-08, and the current palette closest to each. Migration 049
// rewrites stored values; resolveTheme folds any it has not reached yet. Never reuse these names.
const RETIRED_PALETTES = Object.freeze({ champagne: 'rose', slate: 'navy' });
const THEME_MODES = Object.freeze(['auto', 'light', 'dark']);
// The palette whose colours a person (or a wedding) picks; its stylesheet is /css/custom/<key>.css.
const CUSTOM_PALETTE = 'custom';
// Background of custom colours: n = neutral, or a light tint of the primary, secondary or accent.
const CUSTOM_BACKGROUNDS = Object.freeze(['n', 'p', 's', 'a']);

/**
 * Fixed option lists. Values are stored in the database exactly as written here (several are
 * also enforced by CHECK constraints), so never rename a value without a migration. Views show
 * them translated via the i18n keys built from these values (see src/i18n/en.js).
 */

const BUDGET_CATEGORIES = Object.freeze([
    'Venue',
    'Catering',
    'Photography',
    'Flowers',
    'Music',
    'Attire',
    'Invitations',
    'Transportation',
    'Honeymoon',
    'Decorations',
    'Other'
]);
// Expenses in a deleted category move here; it can't be deleted.
const FALLBACK_BUDGET_CATEGORY = 'Other';
const BUDGET_CATEGORY_NAME_MAX = 60;
// Categories per wedding, suggested ones included.
const MAX_BUDGET_CATEGORIES = 40;

const TASK_CATEGORIES = Object.freeze([
    'Venue',
    'Catering',
    'Attire',
    'Flowers',
    'Photography',
    'Invitations',
    'Honeymoon',
    'Beauty',
    'Other'
]);

const TASK_STATUSES = Object.freeze(['active', 'done']);
// Highest first: the checklist sorts by this order within a due date.
const TASK_PRIORITIES = Object.freeze(['high', 'normal', 'low']);
const DEFAULT_TASK_PRIORITY = 'normal';

const RSVP_STATUSES = Object.freeze(['Pending', 'Confirmed', 'Declined']);
/** Random bytes in a guest's RSVP link: a link nobody can guess or count through. */
const RSVP_TOKEN_BYTES = 32;
/** Guests added by one paste (a big wedding's whole list fits). */
const MAX_GUEST_IMPORT_ROWS = 500;

const VENDOR_CATEGORIES = Object.freeze([
    'Photographer',
    'Videographer',
    'Florist',
    'Caterer',
    'Venue',
    'DJ / Band',
    'Hair & Makeup',
    'Cake',
    'Officiant',
    'Transportation',
    'Other'
]);

const VENDOR_STATUSES = Object.freeze(['Researching', 'Contacted', 'Booked', 'Declined']);

/**
 * The six default playlist sections every wedding starts with, in ceremony order (REQ-086: editors
 * can then add, rename, reorder and delete). `slug` is `music_sections.preset` and names its
 * translation (`music.section.<slug>`); `name` is how songs were stored before sections existed.
 */
const MUSIC_SECTIONS = Object.freeze([
    { name: 'Processional', slug: 'processional' },
    { name: 'Ceremony', slug: 'ceremony' },
    { name: 'Cocktail Hour', slug: 'cocktail-hour' },
    { name: 'First Dance', slug: 'first-dance' },
    { name: 'Reception', slug: 'reception' },
    { name: 'Last Dance', slug: 'last-dance' }
]);

/** Longest typed music section name (also a CHECK in migration 066). */
const MUSIC_SECTION_NAME_MAX = 60;
/** Music sections one wedding can have. */
const MUSIC_SECTIONS_MAX = 20;

/** Example tasks offered on an empty checklist. `key` is the i18n key of the task text. */
const EXAMPLE_TASKS = Object.freeze([
    { key: 'examples.bookVenue', category: 'Venue' },
    { key: 'examples.chooseCaterer', category: 'Catering' },
    { key: 'examples.orderAttire', category: 'Attire' },
    { key: 'examples.bookPhotographer', category: 'Photography' },
    { key: 'examples.sendSaveTheDates', category: 'Invitations' },
    { key: 'examples.bookHairMakeup', category: 'Beauty' },
    { key: 'examples.chooseFlowers', category: 'Flowers' },
    { key: 'examples.bookHoneymoon', category: 'Honeymoon' },
    { key: 'examples.finaliseGuestList', category: 'Other' },
    { key: 'examples.arrangeTransport', category: 'Other' }
]);

// Wrap-up tasks added after the wedding, due this many days after the day itself.
const WRAPUP_TASKS = Object.freeze([
    { key: 'wrapup.returnRentals', daysAfter: 2 },
    { key: 'wrapup.payBalances', daysAfter: 7 },
    { key: 'wrapup.sendThanks', daysAfter: 21 },
    { key: 'wrapup.reviewVendors', daysAfter: 21 },
    { key: 'wrapup.collectPhotos', daysAfter: 30 },
    { key: 'wrapup.preserveKeepsakes', daysAfter: 30 }
]);
const RATING_MAX = 5;
/** Whether a vendor is free on the wedding day; 'hold' means they keep it free until hold_until. */
const VENDOR_AVAILABILITY = Object.freeze(['unknown', 'available', 'hold', 'unavailable']);
const PROPOSAL_STATUSES = Object.freeze(['received', 'accepted', 'declined']);
/** Per vendor; more than any real back-and-forth of quotes. */
const MAX_PROPOSALS_PER_VENDOR = 20;
// Fewer than this and there is nothing to compare.
const MIN_VENDORS_TO_COMPARE = 2;
// Catch-all categories group unrelated vendors, so they are never offered for comparing.
const UNCOMPARABLE_CATEGORIES = Object.freeze(['Other']);

// Files (stored in PostgreSQL, see migration 015).
const FILE_KINDS = Object.freeze(['contract', 'floor_plan', 'inspiration', 'other']);
const BYTES_PER_MB = 1024 * 1024;
const MAX_FILE_MB = 10;
const MAX_WEDDING_FILES_MB = 250;
const MAX_FILE_BYTES = MAX_FILE_MB * BYTES_PER_MB;
const MAX_WEDDING_FILE_BYTES = MAX_WEDDING_FILES_MB * BYTES_PER_MB;
const FILE_NOTE_MAX = 300;
// Menu group icons a person uploads (migration 050 checks the same byte limit).
const BYTES_PER_KB = 1024;
const NAV_ICON_MAX_KB = 100;
const NAV_ICON_MAX_BYTES = NAV_ICON_MAX_KB * BYTES_PER_KB;
const NAV_ICON_LIMIT = 20;
const NAV_ICON_NAME_MAX = 60;
const NAV_ICON_TYPES = Object.freeze(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
// Everything one person has uploaded, across all their weddings: stops one account filling the database.
const MAX_USER_FILES_GB = 1;
const MAX_USER_FILE_BYTES = MAX_USER_FILES_GB * 1024 * BYTES_PER_MB;
// What one vendor's members may upload to a wedding, so a vendor cannot use up the wedding's 250 MB.
const MAX_VENDOR_FILES_MB = 50;
const MAX_VENDOR_FILE_BYTES = MAX_VENDOR_FILES_MB * BYTES_PER_MB;
const FILES_PER_PAGE = 24;

// Messages and questionnaires library (a person's own, like templates).
const MESSAGE_KINDS = Object.freeze(['email', 'follow_up', 'proposal']);
const QUESTION_TYPES = Object.freeze(['short', 'long', 'choice']);
const MAX_MESSAGES_PER_USER = 100;
const MAX_QUESTIONNAIRES_PER_USER = 50;
/** A planner's service packages (their library). */
const MAX_PACKAGES_PER_USER = 50;
/** Named tax rates a planner keeps in their library (CLD-035). */
const MAX_TAX_RATES_PER_USER = 20;
/** A tax rate is a percentage above 0 and at most this. */
const MAX_TAX_PERCENT = 100;
/** Cost codes (services with an hourly rate) each planner, and each company, can have. */
const MAX_COST_CODES_PER_OWNER = 50;
/** Longest cost code name (also a CHECK in migration 056). */
const COST_CODE_NAME_MAX = 80;
/** Lines, installments and recorded payments per invoice. */
const MAX_INVOICE_LINES = 50;
const MAX_INVOICE_INSTALLMENTS = 24;
const MAX_INVOICE_PAYMENTS = 100;
/** Days after the issue date an invoice is due when the planner picks no date (owner decision, CLD-036). */
const INVOICE_DUE_DAYS = 30;
/**
 * Currencies a planner can bill in (users.invoice_currency, copied onto invoices.currency; CLD-035).
 * ISO 4217 codes; US dollars are the default. Adding one is safe; never remove one an invoice uses.
 */
const INVOICE_CURRENCIES = Object.freeze(['USD', 'CAD', 'MXN', 'BRL', 'EUR', 'GBP', 'CHF', 'AUD', 'NZD']);
/** How a planner was paid (or refunded); stored in invoice_payments.method. */
const INVOICE_PAYMENT_METHODS = Object.freeze(['bank', 'card', 'check', 'cash', 'other']);
/** A recorded payment adds to what the couple paid; a refund takes it back. */
const INVOICE_PAYMENT_KINDS = Object.freeze(['payment', 'refund']);
/** An invoice's one discount (CLD-035): a fixed amount, or a percentage of the subtotal. */
const INVOICE_DISCOUNT_KINDS = Object.freeze(['amount', 'percent']);
/** A percentage discount is at most the whole subtotal. */
const MAX_DISCOUNT_PERCENT = 100;
// Questionnaires sent to one wedding (each is a copy, with its answers).
const MAX_SENT_QUESTIONNAIRES = 30;
const MAX_QUESTIONS = 30;
const MAX_CHOICE_OPTIONS = 20;
const LIBRARY_LIMITS = Object.freeze({
    name: 120,
    subject: 200,
    body: 10000,
    intro: 2000,
    question: 300,
    option: 100,
    answer: 2000
});
// Empty question rows shown under the saved ones in the questionnaire builder.
const SPARE_QUESTION_ROWS = 3;
const REVIEW_MAX = 2000;

/** Which budget category a booked vendor's contract counts under (the two lists use different names). */
const VENDOR_BUDGET_CATEGORY = Object.freeze({
    Photographer: 'Photography',
    Videographer: 'Photography',
    Florist: 'Flowers',
    Caterer: 'Catering',
    Cake: 'Catering',
    Venue: 'Venue',
    'DJ / Band': 'Music',
    'Hair & Makeup': 'Attire',
    Transportation: 'Transportation',
    Officiant: 'Other',
    Other: 'Other'
});

/** Vendor status whose contract and payments count in full. */
const COUNTED_STATUS = 'Booked';
/**
 * Checklist tasks added when a vendor becomes Booked, dated back from the wedding day
 * (`daysBefore`) or forward from the booking day (`daysAfterBooking`). `key` names the task's
 * wording (`vendorTasks.<key>`). Nothing here is AI: the same three tasks for every vendor.
 */
const BOOKED_VENDOR_TASKS = Object.freeze([
    Object.freeze({ key: 'deposit', daysAfterBooking: 7, priority: 'high' }),
    Object.freeze({ key: 'finalPayment', daysBefore: 30, priority: 'high' }),
    Object.freeze({ key: 'confirmArrival', daysBefore: 7, priority: 'normal' })
]);
/**
 * Limits for a person's own version of the booked-vendor tasks (users.vendor_task_prefs, CLD-051):
 * the wording may hold {name} for the vendor's name, and days count as in BOOKED_VENDOR_TASKS.
 */
const VENDOR_TASK_TEXT_MAX = 200;
const VENDOR_TASK_DAYS_MAX = 365;
/** The checklist category (TASK_CATEGORIES) a booked vendor's tasks go under. */
const VENDOR_TASK_CATEGORY = Object.freeze({
    Photographer: 'Photography',
    Videographer: 'Photography',
    Florist: 'Flowers',
    Caterer: 'Catering',
    Cake: 'Catering',
    Venue: 'Venue',
    'Hair & Makeup': 'Beauty'
});
/** Vendor status whose already-paid payments still count (that money is gone). */
const PAID_ONLY_STATUS = 'Declined';
/** "Payments due" on a wedding's dashboard: overdue, plus due within this many days. */
const PAYMENT_DUE_WINDOW_DAYS = 30;
/** Filters for the planner's cross-wedding "Payments due" list; the first is the default. */
const PLANNER_PAYMENT_FILTERS = Object.freeze(['month', 'next30', 'overdue']);

/**
 * The parts of the event day, in the order day-of mode lists them (migration 045). Setup and
 * teardown are checklists for the team; the guest website shows only the event.
 */
const SCHEDULE_PHASES = Object.freeze(['setup', 'event', 'teardown']);

/**
 * When the event day starts, as "HH:MM". Items starting earlier belong to the night after the
 * wedding (a 1 AM shuttle), so the timeline lists them after the evening, not before the morning.
 */
const SCHEDULE_DAY_STARTS_AT = '05:00';

/** What can be saved as a template. */
const TEMPLATE_KINDS = Object.freeze(['checklist', 'schedule', 'wedding']);
/** Per account, so one person can't fill the database with templates. */
const MAX_TEMPLATES_PER_USER = 100;
// Wedding colours page: swatches per wedding and the length of a swatch's name.
const MAX_WEDDING_COLORS = 12;
const COLOR_NAME_MAX = 40;

// Venue layout (see src/validators/layout.js). Sizes are in the room's unit; positions are centres.
const LAYOUT_UNITS = Object.freeze(['ft', 'm']);
const DEFAULT_ROOM = Object.freeze({ width: 60, depth: 40, unit: 'ft' });
const ROOM_SIZE_MIN = 5;
const ROOM_SIZE_MAX = 500;
const PIECE_SIZE_MIN = 0.5;
const PIECE_SIZE_MAX = 200;
// Trials (the playground): deleted after this long without a visit; last_seen_at is written at most this often.
const TRIAL_IDLE_HOURS = 24;
const TRIAL_TOUCH_MINUTES = 5;
/** How long an appointment with a start time but no end time lasts (calendar files, "Coming up"). */
const APPOINTMENT_DEFAULT_MINUTES = 60;

/** A lead's stages, in pipeline order. Must match the CHECK constraint on leads.stage (migration 034). */
/** Longest wedding name; a lead's name has the same limit, since booking makes it the wedding's. */
const WEDDING_NAME_MAX = 200;

const LEAD_STAGES = Object.freeze(['inquiry', 'consultation', 'proposal', 'contract', 'booked', 'lost']);
/** Stages a planner picks; a lead becomes "booked" only by booking it, which creates its wedding. */
const LEAD_PICKABLE_STAGES = Object.freeze(LEAD_STAGES.filter((stage) => stage !== 'booked'));
/** At most this many leads are deleted in one "Delete selected" (CLD-027): a page's worth of junk form inquiries. */
const LEAD_BULK_DELETE_MAX = 200;
/** Leads still being worked on: their follow-up dates count as due. */
const LEAD_OPEN_STAGES = Object.freeze(['inquiry', 'consultation', 'proposal', 'contract']);
/** The business view looks back (revenue, lead conversion) and ahead (weddings) this many months. */
const BUSINESS_MONTHS = 12;
/** A wedding this close with open problems is flagged as at risk "soon" on the business view. */
const BUSINESS_SOON_DAYS = 30;
/*
 * Planner bandwidth on the business view's month drill-down. These are assumptions to start
 * from (owner decision pending, see notes/actions.md CLD-084), so each is shown next to the answer.
 */
/** Hours a month a planner can work when they have not set their own (about 28 a week). */
const DEFAULT_MONTHLY_HOURS = 120;
/** The most hours a month a planner can enter: every hour of a 31-day month. */
const MONTHLY_HOURS_MAX = 744;
/** Full months of logged time the "hours per wedding a month" average is taken from. */
const BANDWIDTH_HISTORY_MONTHS = 3;
/** Below this share of their hours, a planner has room for more weddings. */
const BANDWIDTH_ROOM_PCT = 75;
/** Up to this share, a small overload: automation or part-time help may cover it; above it, another planner. */
const BANDWIDTH_AUTOMATE_PCT = 120;
/** Form inquiries one planner takes in a rolling day: plenty for a business, a ceiling for a flood. */
const INQUIRY_DAILY_LIMIT = 50;
/** How long the embedded inquiry form's signed token stays good (CLD-026): a visitor can take their time. */
const INQUIRY_EMBED_TOKEN_MS = 6 * 60 * 60 * 1000;
/** The hidden field holding that token. */
const FORM_TOKEN_FIELD = '_form_token';
/** The inquiry form's optional questions a planner can choose to ask (CLD-026); name and email are always asked. */
const INQUIRY_OPTIONAL_FIELDS = Object.freeze(['phone', 'wedding_date', 'guests', 'budget', 'message']);
/** Height (px) in the embed code planners paste; they can change it on their site. */
const INQUIRY_EMBED_HEIGHT = 1100;
/** The same inquiry sent again within this many seconds (a double click on Send) is not a new lead. */
const INQUIRY_REPEAT_SECONDS = 60;
// A trial wedding is dated this many days ahead, so its countdown and deadlines look real.
const TRIAL_WEDDING_DAYS_AHEAD = 180;
// A planner's trial also has a nearer wedding, so its dashboard shows one that is close.
const TRIAL_SOON_WEDDING_DAYS_AHEAD = 60;
// Custom fields: what they belong to, their types, and limits.
const CUSTOM_FIELD_ENTITIES = Object.freeze(['guest', 'vendor', 'task']);
const CUSTOM_FIELD_TYPES = Object.freeze(['text', 'number', 'yesno', 'choice']);
const MAX_CUSTOM_FIELDS = 10; // per entity per wedding
const CUSTOM_FIELD_LABEL_MAX = 60;
const CUSTOM_FIELD_OPTIONS_MAX = 20;
const CUSTOM_VALUE_MAX = 500;
const MAX_LAYOUT_ITEMS = 200;
// Rooms (or floors) per venue.
const MAX_ROOMS = 10;
const ROOM_NAME_MAX = 60;
const LAYOUT_LABEL_MAX = 60;
const LAYOUT_SHAPES = Object.freeze(['rect', 'round']);
// What can be added besides seating tables, with a typical size in feet (width, depth, shape).
const LAYOUT_FIXTURES = Object.freeze({
    dance_floor: { width: 20, depth: 20, shape: 'rect' },
    stage: { width: 16, depth: 8, shape: 'rect' },
    bar: { width: 12, depth: 3, shape: 'rect' },
    buffet: { width: 16, depth: 3, shape: 'rect' },
    dj: { width: 6, depth: 3, shape: 'rect' },
    cake: { width: 4, depth: 4, shape: 'round' },
    gifts: { width: 6, depth: 3, shape: 'rect' },
    photo_booth: { width: 8, depth: 8, shape: 'rect' },
    entrance: { width: 6, depth: 1, shape: 'rect' },
    other: { width: 6, depth: 6, shape: 'rect' }
});
/** Per template; more than any real checklist or timeline. */
const MAX_TEMPLATE_ITEMS = 300;
// Empty rows at the end of the template editor, to add tasks without JavaScript.
const SPARE_TEMPLATE_ROWS = 3;
// Furthest a template task may lie before (or, negative, after) the wedding: ten years.
const TEMPLATE_DAYS_MAX = 3650;

/** email_log rows are deleted after this many months (CLD-057): long enough to cover a booking's invoices. */
const EMAIL_LOG_RETENTION_MONTHS = 12;
/**
 * Email delivery alarm (CLD-059): the daily job looks back this many hours over every email the
 * app tried to send, and fails (so Render's failure notification reaches the owner, ENG-013) when
 * at least EMAIL_ALARM_MIN_FAILED failed and they are at least EMAIL_ALARM_FAILED_SHARE of them.
 */
const EMAIL_ALARM_WINDOW_HOURS = 24;
const EMAIL_ALARM_MIN_FAILED = 3;
const EMAIL_ALARM_FAILED_SHARE = 0.5;
/** How many of a wedding's sent emails its Sent emails page lists, newest first (CLD-050). */
const SENT_EMAILS_SHOWN = 100;
/** Kinds of email_log row named on that page (emails.kind.*); any other kind shows as 'other'. */
const SENT_EMAIL_KINDS = Object.freeze(['rsvp', 'decision', 'invoice', 'invite', 'inquiry', 'other']);
/** email_log.status values (CHECK in migration 042), shown as emails.state.*. */
const EMAIL_LOG_STATUSES = Object.freeze(['pending', 'sent', 'failed']);
/** The summary lists what is overdue or due within this many days, unless the person picks another choice. */
const REMINDER_WINDOW_DAYS = 7;
const REMINDER_DAY_CHOICES = Object.freeze([1, 3, 7, 14, 30]);
const REMINDER_FREQUENCIES = Object.freeze(['daily', 'weekly']);
/** Weekly summaries go out on this ISO weekday (1 = Monday), in APP_TIME_ZONE. */
const REMINDER_WEEKLY_DAY = 1;
/** What a summary can include, in the order the email lists them. */
const REMINDER_KINDS = Object.freeze(['payments', 'tasks', 'decisions', 'appointments', 'hotels', 'invoices']);
/**
 * Event emails a person can choose (users.notify_kinds): a new inquiry for a planner, a guest's
 * RSVP for a wedding's owner, and an answer to a decision for the person who asked it. Billing
 * notices and invoices sent on purpose are not optional.
 */
const NOTIFY_KINDS = Object.freeze(['inquiries', 'rsvps', 'decisions']);
/**
 * How RSVP emails come (users.rsvp_email_mode, CLD-050): one per answer, or one summary a day sent
 * with the daily reminders job. One per answer is the default (owner decision 2026-12-22).
 */
const RSVP_EMAIL_MODES = Object.freeze(['each', 'daily']);
/** A first daily RSVP summary covers this many hours back. */
const RSVP_DIGEST_FIRST_HOURS = 24;
/** The trial-ending email goes out this many days (or fewer) before the trial ends. */
const TRIAL_NOTICE_DAYS = 3;
/** A wedding that ended longer ago than this stops appearing in summaries (unticked leftovers would repeat forever). */
const REMINDER_PAST_WEDDING_DAYS = 30;
/** Roles that get the daily summary for a wedding (a viewer can't act on anything). */
const REMINDER_ROLES = Object.freeze(['owner', 'editor', 'client']);

/**
 * Which success messages go into a wedding's activity log, by their i18n key's first part, and
 * the section each is listed under (a nav or heading key). Anything else (settings, templates,
 * the library, time tracking, sign-in) is personal and never logged.
 */
const ACTIVITY_SECTIONS = Object.freeze({
    appointments: 'nav.appointments',
    budget: 'nav.budget',
    whatIf: 'nav.budget',
    checklist: 'nav.checklist',
    colors: 'nav.colors',
    contract: 'nav.vendors',
    invoices: 'nav.invoices',
    dashboard: 'nav.dashboard',
    dayof: 'nav.schedule',
    emergency: 'nav.schedule',
    decisions: 'nav.decisions',
    fields: 'nav.fields',
    files: 'nav.files',
    gifts: 'nav.gifts',
    guestImport: 'nav.guests',
    guests: 'nav.guests',
    hotels: 'nav.hotels',
    inspiration: 'nav.inspiration',
    layout: 'nav.layout',
    music: 'nav.music',
    paymentPlan: 'nav.vendors',
    payments: 'nav.vendors',
    proposals: 'nav.vendors',
    questionnaires: 'nav.questionnaires',
    rsvpLinks: 'nav.guests',
    schedule: 'nav.schedule',
    seating: 'nav.seating',
    vendor: 'nav.vendors',
    vendors: 'nav.vendors',
    website: 'nav.website',
    wrapup: 'wrapup.heading'
});
/**
 * Success messages from sections that are otherwise personal (Settings, invites) but change the
 * wedding itself: its details, members and invites (CLD-011), with the section the log shows. They
 * are logged only from routes that opt in (`logWeddingSettings`, or the invite controller on a
 * join), because the same keys also come from account pages such as the agency's invites. Their
 * values are never stored: they hold invited emails and founding-planner numbers.
 */
const ACTIVITY_SETTINGS_KEYS = Object.freeze({
    'settings.weddingSaved': 'nav.settings',
    'settings.inviteSent': 'nav.settings',
    'settings.inviteCreatedCopyLink': 'nav.settings',
    'settings.shareLinkCreated': 'nav.settings',
    'settings.handoverSent': 'nav.settings',
    'settings.handoverCreated': 'nav.settings',
    'settings.inviteRevoked': 'nav.settings',
    'settings.colleagueAdded': 'nav.settings',
    'settings.roleSaved': 'nav.settings',
    'settings.memberRemoved': 'nav.settings',
    'invite.joined': 'nav.settings',
    'invite.handedOver': 'nav.settings',
    'planner.foundingClaimed': 'nav.settings'
});
/** Moves of one piece on a plan by one person within this many minutes are one log entry. */
const DRAG_LOG_MINUTES = 10;
/** Success messages from those sections that changed nothing ("no examples left to add"). */
const ACTIVITY_SKIPPED_KEYS = Object.freeze([
    'checklist.examplesNone',
    'wrapup.tasksNone',
    'colors.limit',
    'layout.limit',
    'layout.lastRoom',
    'questionnaires.limit'
]);
/**
 * Log wording for success messages that read wrongly out of context (CLD-011): second person
 * ("Saved your rating"), a bare "Saved." or a removal with no name. The log shows the wording
 * only when the entry has every value it names; older entries keep their message.
 */
const ACTIVITY_WORDING = Object.freeze({
    'appointments.removed': 'activity.log.appointmentRemoved',
    'budget.expenseRemoved': 'activity.log.expenseRemoved',
    'checklist.taskAdded': 'activity.log.taskAdded',
    'checklist.taskRemoved': 'activity.log.taskRemoved',
    'checklist.taskSaved': 'activity.log.taskSaved',
    'invite.handedOver': 'activity.log.handedOver',
    'invite.joined': 'activity.log.joined',
    'planner.foundingClaimed': 'activity.log.handedOver',
    'settings.colleagueAdded': 'activity.log.colleagueAdded',
    'settings.handoverCreated': 'activity.log.handoverCreated',
    'settings.handoverSent': 'activity.log.handoverSent',
    'settings.inviteCreatedCopyLink': 'activity.log.inviteCreated',
    'settings.inviteSent': 'activity.log.inviteSent',
    'settings.roleSaved': 'activity.log.roleSaved',
    'settings.shareLinkCreated': 'activity.log.shareLinkCreated',
    'colors.appOff': 'activity.log.coloursOff',
    'colors.appOn': 'activity.log.coloursOn',
    'colors.deleted': 'activity.log.colourRemoved',
    'decisions.deleted': 'activity.log.decisionRemoved',
    'fields.deleted': 'activity.log.fieldRemoved',
    'files.deleted': 'activity.log.fileRemoved',
    'gifts.removed': 'activity.log.giftRemoved',
    'guests.removed': 'activity.log.guestRemoved',
    'hotels.removed': 'activity.log.hotelRemoved',
    'inspiration.photoRemoved': 'activity.log.photoRemoved',
    'invoices.deleted': 'activity.log.invoiceRemoved',
    'layout.added': 'activity.log.pieceAdded',
    'layout.deleted': 'activity.log.pieceRemoved',
    'layout.pieceSaved': 'activity.log.pieceSaved',
    'layout.placed': 'activity.log.piecePlaced',
    'layout.roomAdded': 'activity.log.roomAdded',
    'music.trackRemoved': 'activity.log.songRemoved',
    'payments.deleted': 'activity.log.paymentRemoved',
    'proposals.removed': 'activity.log.proposalRemoved',
    'questionnaires.answered': 'activity.log.questionnaireAnswered',
    'seating.tableRemoved': 'activity.log.tableRemoved',
    'vendors.removed': 'activity.log.vendorRemoved',
    'wrapup.ratingSaved': 'activity.log.ratingSaved'
});
/**
 * Day-of mode's "last-minute changes": schedule and emergency changes from the activity log, made
 * in the last DAY_OF_CHANGES_HOURS, newest first. Ticks (dayof.*) are left out: the list shows them.
 * 'schedule.removed' is the message of removals logged before they named the item.
 */
const DAY_OF_CHANGE_KEYS = Object.freeze([
    'schedule.added',
    'schedule.saved',
    'schedule.removedNamed',
    'schedule.removed',
    'emergency.saved'
]);
const DAY_OF_CHANGES_HOURS = 24;
const DAY_OF_CHANGES_LIMIT = 10;
/** Entries on one page of the activity log. */
const ACTIVITY_PAGE_SIZE = 100;
/** Money changes shown on a vendor's own page; the money history has them all (REQ-115). */
const VENDOR_MONEY_CHANGES_SHOWN = 10;
/** How a payment plan's deposit is given (REQ-116): a share of the contract total, or an amount. */
const DEPOSIT_KINDS = Object.freeze(['percent', 'amount']);
/** Days before the wedding a payment plan's final payment is due unless changed, like the booked-vendor task. */
const FINAL_PAYMENT_DAYS = BOOKED_VENDOR_TASKS.find(({ key }) => key === 'finalPayment').daysBefore;

/**
 * The Settings page's sections and the cards each holds by default. Each person can fold
 * sections, reorder them, and move cards within and between them (users.settings_layout); only
 * the cards they can use are shown. Ids are stored in people's choices, so never rename one.
 * Each card's name for the arrange controls is `SETTINGS_CARD_TITLES[id]`.
 */
const SETTINGS_SECTIONS = Object.freeze([
    Object.freeze({ id: 'wedding', cards: Object.freeze(['details', 'members', 'invite', 'delete', 'leave']) }),
    Object.freeze({ id: 'account', cards: Object.freeze(['profile', 'password', 'becomePlanner', 'deleteAccount']) }),
    Object.freeze({
        id: 'preferences',
        // 'reminders' is the Emails card; 'notifications' was folded into it (REQ-092) and is retired.
        cards: Object.freeze(['reminders', 'vendorTasks', 'appearance', 'menu', 'business'])
    }),
    Object.freeze({ id: 'weddings', cards: Object.freeze(['weddings']) })
]);
const SETTINGS_CARD_TITLES = Object.freeze({
    details: 'settings.weddingDetails',
    members: 'settings.members',
    invite: 'settings.invite',
    delete: 'settings.deleteWedding',
    leave: 'settings.leave',
    profile: 'settings.profile',
    password: 'settings.passwordTitle',
    becomePlanner: 'settings.areYouPlanner',
    deleteAccount: 'settings.deleteAccount',
    reminders: 'settings.emails',
    vendorTasks: 'vendorTaskPrefs.cardTitle',
    appearance: 'settings.appearance',
    menu: 'navSettings.cardTitle',
    business: 'settings.business',
    weddings: 'settings.yourWeddings'
});

/**
 * The main menu's groups and pages, in their default order. `needs` names who sees a page (the rules
 * are in utils/nav.js); people can hide, rename, move, reorder, pin and add shortcuts to pages, and
 * reorder and rename groups (users.nav_prefs). Ids are stored in those choices: never rename one.
 */
const NAV_GROUPS = [
    {
        id: 'planning',
        items: [
            { id: 'dashboard', href: '/', needs: 'wedding' },
            { id: 'calendar', href: '/calendar', needs: 'weddingOrPlanner' },
            { id: 'checklist', href: '/checklist', needs: 'wedding' },
            { id: 'appointments', href: '/appointments', needs: 'wedding' },
            { id: 'decisions', href: '/decisions', needs: 'wedding' },
            { id: 'files', href: '/files', needs: 'wedding' },
            { id: 'activity', href: '/activity', needs: 'wedding' },
            { id: 'fields', href: '/fields', needs: 'wedding' },
            { id: 'questionnaires', href: '/questionnaires', needs: 'questionnaires' }
        ]
    },
    {
        id: 'money',
        items: [
            { id: 'budget', href: '/budget', needs: 'wedding' },
            { id: 'vendors', href: '/vendors', needs: 'wedding' },
            { id: 'invoices', href: '/invoices', needs: 'invoices' }
        ]
    },
    {
        id: 'guests',
        items: [
            { id: 'guests', href: '/guests', needs: 'wedding' },
            { id: 'seating', href: '/seating', needs: 'wedding' },
            { id: 'gifts', href: '/gifts', needs: 'wedding' },
            { id: 'hotels', href: '/hotels', needs: 'wedding' }
        ]
    },
    // Style (REQ-093, owner's choice 2026-12-21): how the wedding looks and sounds.
    {
        id: 'style',
        items: [
            { id: 'website', href: '/website', needs: 'wedding' },
            { id: 'colors', href: '/colors', needs: 'wedding' },
            { id: 'music', href: '/music', needs: 'wedding' },
            { id: 'inspiration', href: '/inspiration', needs: 'inspiration' }
        ]
    },
    {
        id: 'day',
        items: [
            { id: 'schedule', href: '/schedule', needs: 'wedding' },
            { id: 'layout', href: '/layout', needs: 'wedding' }
        ]
    },
    {
        id: 'planner',
        items: [
            { id: 'allWeddings', href: '/planner', needs: 'planner' },
            { id: 'business', href: '/business', needs: 'planner' },
            { id: 'agency', href: '/agency', needs: 'planner' },
            { id: 'time', href: '/time', needs: 'planner' },
            { id: 'leads', href: '/leads', needs: 'planner' },
            { id: 'templates', href: '/templates', needs: 'planner' },
            { id: 'automations', href: '/automations', needs: 'planner' },
            { id: 'library', href: '/library', needs: 'planner' },
            { id: 'billing', href: '/billing', needs: 'planner' }
        ]
    }
];

/**
 * What each plan includes, as shown on the landing page and /billing (`billing.compare.*` keys).
 * A row with `feature` is included only in the plans PLAN_FEATURES gives that feature, so the list
 * follows the real gate; a row with `comingSoon` names plans it will be part of once it is built
 * (CLD-018); any other row is in every plan. `vars` fill the row's wording from the real limits.
 */
const PLAN_COMPARISON = Object.freeze([
    Object.freeze({
        group: 'planning',
        rows: Object.freeze([
            Object.freeze({ key: 'weddings' }),
            Object.freeze({ key: 'budget' }),
            Object.freeze({ key: 'vendors' }),
            Object.freeze({ key: 'guests' }),
            Object.freeze({ key: 'seating' }),
            Object.freeze({ key: 'timeline' }),
            Object.freeze({ key: 'dayOf' }),
            Object.freeze({ key: 'website' }),
            Object.freeze({ key: 'style' }),
            Object.freeze({
                key: 'files',
                vars: Object.freeze({ fileMb: MAX_FILE_MB, weddingMb: MAX_WEDDING_FILES_MB })
            })
        ])
    }),
    Object.freeze({
        group: 'clients',
        rows: Object.freeze([
            Object.freeze({ key: 'couples' }),
            Object.freeze({ key: 'assistants' }),
            Object.freeze({ key: 'vendorPages' }),
            Object.freeze({ key: 'decisions' }),
            Object.freeze({ key: 'reminders' }),
            Object.freeze({ key: 'activity' })
        ])
    }),
    Object.freeze({
        group: 'business',
        rows: Object.freeze([
            Object.freeze({ key: 'dashboard' }),
            Object.freeze({ key: 'calendar' }),
            Object.freeze({ key: 'time' }),
            Object.freeze({ key: 'invoices', feature: 'invoices' }),
            Object.freeze({ key: 'library' }),
            Object.freeze({ key: 'leads', feature: 'leads' }),
            Object.freeze({ key: 'inquiryForm', feature: 'leads' }),
            Object.freeze({ key: 'businessView', feature: 'business' }),
            Object.freeze({ key: 'automations', feature: 'automations' })
        ])
    }),
    Object.freeze({
        group: 'team',
        rows: Object.freeze([
            Object.freeze({ key: 'teamAccounts', feature: 'team', vars: Object.freeze({ seats: AGENCY_SEATS }) }),
            Object.freeze({ key: 'sharedWeddings', feature: 'team' }),
            Object.freeze({ key: 'workload', feature: 'team' })
        ])
    })
]);

/**
 * Automations (REQ-090): what can start a planner's rule (automations.trigger, also a CHECK in
 * migration 053), and how many rules one planner may have, so one booking cannot add a flood of tasks.
 */
const AUTOMATION_TRIGGERS = Object.freeze(['vendor_booked', 'decision_approved']);
const AUTOMATION_LIMIT = 20;
/** Longest rule name and filter text (also CHECKs in migration 053). */
const AUTOMATION_TEXT_MAX = 120;
/**
 * Ready-made automations (REQ-102): one per vendor category, off until a planner turns it on, which
 * makes an ordinary rule and checklist template of theirs. `id` and each task's `key` name their
 * translations (`automationStarter.<id>.<key>`); the texts are stored in the planner's language.
 */
const AUTOMATION_STARTERS = Object.freeze([
    {
        id: 'venue',
        category: 'Venue',
        tasks: [
            { key: 'walkThrough', category: 'Venue', daysBefore: 90 },
            { key: 'access', category: 'Venue', daysBefore: 45 },
            { key: 'rainPlan', category: 'Venue', daysBefore: 45 },
            { key: 'layout', category: 'Venue', daysBefore: 14 }
        ]
    },
    {
        id: 'caterer',
        category: 'Caterer',
        tasks: [
            { key: 'tasting', category: 'Catering', daysBefore: 120 },
            { key: 'menu', category: 'Catering', daysBefore: 60 },
            { key: 'dietary', category: 'Catering', daysBefore: 30 },
            { key: 'headcount', category: 'Catering', daysBefore: 14 }
        ]
    },
    {
        id: 'photographer',
        category: 'Photographer',
        tasks: [
            { key: 'style', category: 'Photography', daysBefore: 90 },
            { key: 'family', category: 'Photography', daysBefore: 30 },
            { key: 'locations', category: 'Photography', daysBefore: 30 },
            { key: 'timeline', category: 'Photography', daysBefore: 14 }
        ]
    },
    {
        id: 'florist',
        category: 'Florist',
        tasks: [
            { key: 'colours', category: 'Flowers', daysBefore: 120 },
            { key: 'proposal', category: 'Flowers', daysBefore: 90 },
            { key: 'counts', category: 'Flowers', daysBefore: 30 },
            { key: 'delivery', category: 'Flowers', daysBefore: 10 }
        ]
    },
    {
        id: 'music',
        category: 'DJ / Band',
        tasks: [
            { key: 'style', category: 'Other', daysBefore: 60 },
            { key: 'keySongs', category: 'Other', daysBefore: 45 },
            { key: 'doNotPlay', category: 'Other', daysBefore: 30 },
            { key: 'names', category: 'Other', daysBefore: 14 }
        ]
    }
]);

export {
    AUTOMATION_TRIGGERS,
    AUTOMATION_LIMIT,
    AUTOMATION_TEXT_MAX,
    AUTOMATION_STARTERS,
    INQUIRY_DAILY_LIMIT,
    INQUIRY_EMBED_TOKEN_MS,
    FORM_TOKEN_FIELD,
    INQUIRY_EMBED_HEIGHT,
    INQUIRY_OPTIONAL_FIELDS,
    INQUIRY_REPEAT_SECONDS,
    ACTIVITY_SECTIONS,
    ACTIVITY_SETTINGS_KEYS,
    ACTIVITY_SKIPPED_KEYS,
    DRAG_LOG_MINUTES,
    ACTIVITY_WORDING,
    ACTIVITY_PAGE_SIZE,
    VENDOR_MONEY_CHANGES_SHOWN,
    DEPOSIT_KINDS,
    FINAL_PAYMENT_DAYS,
    DAY_OF_CHANGE_KEYS,
    DAY_OF_CHANGES_HOURS,
    DAY_OF_CHANGES_LIMIT,
    RSVP_TOKEN_BYTES,
    AGENCY_SEATS,
    AGENCY_ROLE_RANK,
    AGENCY_NAME_MAX,
    AGENCY_INVITE_TOKEN_BYTES,
    MAX_GUEST_IMPORT_ROWS,
    VENDOR_AVAILABILITY,
    PROPOSAL_STATUSES,
    MAX_PROPOSALS_PER_VENDOR,
    MIN_VENDORS_TO_COMPARE,
    UNCOMPARABLE_CATEGORIES,
    ACCOUNT_TYPES,
    FOUNDING_TIERS,
    FOUNDING_SPOTS,
    FOUNDING_DISCOUNT_PCT,
    PLANS,
    BILLING_INTERVALS,
    PLAN_PRICES_USD,
    TRIAL_DAYS,
    FOUNDING_TRIAL_DAYS,
    FEEDBACK_MESSAGE_MAX,
    PLAN_FEATURES,
    PLAN_COMPARISON,
    WRITABLE_SUBSCRIPTION_STATUSES,
    ENDED_SUBSCRIPTION_STATUSES,
    PALETTES,
    RETIRED_PALETTES,
    THEME_MODES,
    CUSTOM_PALETTE,
    CUSTOM_BACKGROUNDS,
    BUDGET_CATEGORIES,
    BUDGET_CATEGORY_NAME_MAX,
    FALLBACK_BUDGET_CATEGORY,
    MAX_BUDGET_CATEGORIES,
    TASK_CATEGORIES,
    TASK_STATUSES,
    TASK_PRIORITIES,
    WRAPUP_TASKS,
    RATING_MAX,
    FILE_KINDS,
    BYTES_PER_MB,
    MAX_FILE_MB,
    MAX_WEDDING_FILES_MB,
    MAX_FILE_BYTES,
    NAV_ICON_MAX_KB,
    NAV_ICON_MAX_BYTES,
    NAV_ICON_LIMIT,
    NAV_ICON_NAME_MAX,
    NAV_ICON_TYPES,
    MAX_WEDDING_FILE_BYTES,
    FILE_NOTE_MAX,
    MAX_USER_FILES_GB,
    MAX_USER_FILE_BYTES,
    MAX_VENDOR_FILES_MB,
    MAX_VENDOR_FILE_BYTES,
    FILES_PER_PAGE,
    MESSAGE_KINDS,
    QUESTION_TYPES,
    MAX_MESSAGES_PER_USER,
    MAX_QUESTIONNAIRES_PER_USER,
    MAX_PACKAGES_PER_USER,
    MAX_TAX_RATES_PER_USER,
    MAX_TAX_PERCENT,
    MAX_COST_CODES_PER_OWNER,
    COST_CODE_NAME_MAX,
    MAX_INVOICE_LINES,
    MAX_INVOICE_INSTALLMENTS,
    MAX_INVOICE_PAYMENTS,
    INVOICE_DUE_DAYS,
    INVOICE_CURRENCIES,
    INVOICE_PAYMENT_METHODS,
    INVOICE_PAYMENT_KINDS,
    INVOICE_DISCOUNT_KINDS,
    MAX_DISCOUNT_PERCENT,
    MAX_SENT_QUESTIONNAIRES,
    MAX_QUESTIONS,
    MAX_CHOICE_OPTIONS,
    LIBRARY_LIMITS,
    SPARE_QUESTION_ROWS,
    REVIEW_MAX,
    DEFAULT_TASK_PRIORITY,
    RSVP_STATUSES,
    VENDOR_CATEGORIES,
    VENDOR_STATUSES,
    MUSIC_SECTIONS,
    MUSIC_SECTION_NAME_MAX,
    MUSIC_SECTIONS_MAX,
    EXAMPLE_TASKS,
    VENDOR_BUDGET_CATEGORY,
    COUNTED_STATUS,
    BOOKED_VENDOR_TASKS,
    VENDOR_TASK_TEXT_MAX,
    VENDOR_TASK_DAYS_MAX,
    VENDOR_TASK_CATEGORY,
    PAID_ONLY_STATUS,
    PAYMENT_DUE_WINDOW_DAYS,
    PLANNER_PAYMENT_FILTERS,
    SCHEDULE_DAY_STARTS_AT,
    SCHEDULE_PHASES,
    TEMPLATE_KINDS,
    MAX_TEMPLATES_PER_USER,
    MAX_WEDDING_COLORS,
    COLOR_NAME_MAX,
    LAYOUT_UNITS,
    DEFAULT_ROOM,
    ROOM_SIZE_MIN,
    ROOM_SIZE_MAX,
    PIECE_SIZE_MIN,
    PIECE_SIZE_MAX,
    TRIAL_IDLE_HOURS,
    TRIAL_TOUCH_MINUTES,
    APPOINTMENT_DEFAULT_MINUTES,
    WEDDING_NAME_MAX,
    LEAD_STAGES,
    LEAD_BULK_DELETE_MAX,
    LEAD_PICKABLE_STAGES,
    LEAD_OPEN_STAGES,
    BUSINESS_MONTHS,
    BUSINESS_SOON_DAYS,
    DEFAULT_MONTHLY_HOURS,
    MONTHLY_HOURS_MAX,
    BANDWIDTH_HISTORY_MONTHS,
    BANDWIDTH_ROOM_PCT,
    BANDWIDTH_AUTOMATE_PCT,
    TRIAL_WEDDING_DAYS_AHEAD,
    TRIAL_SOON_WEDDING_DAYS_AHEAD,
    CUSTOM_FIELD_ENTITIES,
    CUSTOM_FIELD_TYPES,
    MAX_CUSTOM_FIELDS,
    CUSTOM_FIELD_LABEL_MAX,
    CUSTOM_FIELD_OPTIONS_MAX,
    CUSTOM_VALUE_MAX,
    MAX_LAYOUT_ITEMS,
    MAX_ROOMS,
    ROOM_NAME_MAX,
    LAYOUT_LABEL_MAX,
    LAYOUT_SHAPES,
    LAYOUT_FIXTURES,
    MAX_TEMPLATE_ITEMS,
    SPARE_TEMPLATE_ROWS,
    TEMPLATE_DAYS_MAX,
    EMAIL_LOG_RETENTION_MONTHS,
    EMAIL_ALARM_WINDOW_HOURS,
    EMAIL_ALARM_MIN_FAILED,
    EMAIL_ALARM_FAILED_SHARE,
    SENT_EMAILS_SHOWN,
    SENT_EMAIL_KINDS,
    EMAIL_LOG_STATUSES,
    REMINDER_WINDOW_DAYS,
    REMINDER_DAY_CHOICES,
    REMINDER_FREQUENCIES,
    REMINDER_WEEKLY_DAY,
    REMINDER_KINDS,
    NOTIFY_KINDS,
    RSVP_EMAIL_MODES,
    RSVP_DIGEST_FIRST_HOURS,
    TRIAL_NOTICE_DAYS,
    REMINDER_ROLES,
    REMINDER_PAST_WEDDING_DAYS,
    NAV_GROUPS,
    SETTINGS_SECTIONS,
    SETTINGS_CARD_TITLES
};
