import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DICTIONARIES, PLACE_MARK, languageFromHeader, translate } from '../../src/i18n/index.js';
import { PLACES } from '../../src/utils/places.js';
import { COMING_NEXT, FEATURES, OUTCOMES, SPREADSHEET_COMPARISON } from '../../src/controllers/home.js';
import { LEGAL_SECTIONS } from '../../src/utils/legal.js';
import { MILESTONES } from '../../src/utils/celebrate.js';
import { NAV_ICON_NAMES } from '../../src/utils/nav-icons.js';
import {
    AGENCY_ROLE_RANK,
    BUDGET_CATEGORIES,
    CUSTOM_FIELD_ENTITIES,
    CUSTOM_FIELD_TYPES,
    DEPOSIT_KINDS,
    AUTOMATION_STARTERS,
    EXAMPLE_TASKS,
    PALETTES,
    PLAN_COMPARISON,
    PLANNER_PAYMENT_FILTERS,
    LEAD_STAGES,
    NOTIFY_KINDS,
    SENT_EMAIL_KINDS,
    EMAIL_LOG_STATUSES,
    TEMPLATE_KINDS,
    SCHEDULE_PHASES,
    THEME_MODES,
    RSVP_EMAIL_MODES,
    NAV_GROUPS,
    SETTINGS_SECTIONS,
    CUSTOM_PALETTE,
    CUSTOM_BACKGROUNDS,
    TASK_PRIORITIES,
    INVOICE_DISCOUNT_KINDS,
    INVOICE_PAYMENT_KINDS,
    INVOICE_PAYMENT_METHODS,
    MESSAGE_KINDS,
    QUESTION_TYPES,
    FILE_KINDS,
    WRAPUP_TASKS,
    LAYOUT_FIXTURES,
    LAYOUT_UNITS,
    LAYOUT_SHAPES,
    MUSIC_SECTIONS,
    RSVP_STATUSES,
    TASK_CATEGORIES,
    VENDOR_CATEGORIES,
    VENDOR_STATUSES,
    PROPOSAL_STATUSES,
    VENDOR_AVAILABILITY,
    BOOKED_VENDOR_TASKS,
    INVOICE_CURRENCIES,
    AUTOMATION_TRIGGERS
} from '../../src/constants.js';
import { MILESTONE_KEYS, MILESTONE_STATES } from '../../src/utils/milestones.js';

/** A search description's length range: long enough to say something, short enough not to be cut. */
const DESCRIPTION_LIMITS = { min: 70, max: 160 };
const srcDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src');
const { en } = DICTIONARIES;
const others = Object.entries(DICTIONARIES).filter(([code]) => code !== 'en');

/** Every 'namespace.key' string literal in the app's code and views. */
const findUsedKeys = () => {
    const namespaces = new Set(Object.keys(en).map((key) => key.split('.')[0]));
    const used = new Set();
    const walk = (dir) => {
        for (const name of readdirSync(dir)) {
            const file = path.join(dir, name);
            if (statSync(file).isDirectory()) {
                if (name !== 'i18n') walk(file);
            } else if (/\.(js|ejs)$/.test(name)) {
                for (const match of readFileSync(file, 'utf8').matchAll(/['"]([a-zA-Z]+\.[a-zA-Z0-9_.-]+)['"]/g)) {
                    if (namespaces.has(match[1].split('.')[0])) used.add(match[1]);
                }
            }
        }
    };
    walk(srcDir);
    return used;
};

/** Keys built at runtime from option lists, e.g. t(`rsvp.${guest.rsvp}`). */
const dynamicKeys = () => [
    ...BUDGET_CATEGORIES.map((v) => `budgetCategory.${v}`),
    ...CUSTOM_FIELD_ENTITIES.map((v) => `fields.entity.${v}`),
    ...CUSTOM_FIELD_TYPES.map((v) => `fields.type.${v}`),
    ...TASK_CATEGORIES.map((v) => `taskCategory.${v}`),
    ...VENDOR_CATEGORIES.map((v) => `vendorCategory.${v}`),
    ...VENDOR_STATUSES.map((v) => `vendorStatus.${v}`),
    ...RSVP_STATUSES.flatMap((v) => [`rsvp.${v}`, `rsvpPlural.${v}`]),
    ...MUSIC_SECTIONS.map((s) => `music.section.${s.slug}`),
    ...EXAMPLE_TASKS.map((task) => task.key),
    ...AUTOMATION_STARTERS.flatMap(({ id, tasks }) =>
        ['name', ...tasks.map((task) => task.key)].map((key) => `automationStarter.${id}.${key}`)
    ),
    ...['vendorTasks', 'template', 'reminders', 'emails'].flatMap((id) =>
        ['on', 'off'].map((state) => `automationBuiltin.${id}.${state}`)
    ),
    ...['inquiries', 'decisions', 'rsvps.each', 'rsvps.daily'].map((kind) => `automationBuiltin.email.${kind}`),
    ...['money', 'ahead'].map((kind) => `business.quiet.${kind}`),
    ...['budget_limit', 'category_plan', 'expense', 'contract', 'payment'].map((k) => `moneyHistory.subject.${k}`),
    ...DEPOSIT_KINDS.map((k) => `paymentPlan.kind.${k}`),
    ...['due_date', 'paid_on'].map((k) => `moneyHistory.field.${k}`),
    ...['owner', 'editor', 'client', 'viewer', 'vendor'].map((r) => `role.${r}`),
    ...Object.keys(AGENCY_ROLE_RANK).map((r) => `agency.role.${r}`),
    ...['upcoming', 'past', 'archived', 'all'].map((w) => `planner.when.${w}`),
    ...['task', 'decision'].map((k) => `planner.kind.${k}`),
    ...['open', 'approved', 'changes_requested'].map((s) => `decisionStatus.${s}`),
    ...['editor', 'viewer'].map((r) => `role.${r}Description`),
    ...['client', 'editor', 'viewer', 'planner', 'vendor'].map((r) => `invite.role.${r}`),
    'role.planner',
    ...['client', 'editor', 'viewer'].map((r) => `role.planner.${r}`),
    ...['pending', 'accepted', 'expired'].map((s) => `inviteStatus.${s}`),
    ...Object.keys(DICTIONARIES).map((code) => `language.${code}`),
    ...[...PALETTES, CUSTOM_PALETTE].map((p) => `palette.${p}`),
    ...CUSTOM_BACKGROUNDS.map((b) => `background.${b}`),
    ...TASK_PRIORITIES.map((p) => `priority.${p}`),
    ...MESSAGE_KINDS.flatMap((k) => [`messageKind.${k}`, `messageKindPlural.${k}`, `library.empty.${k}`]),
    ...QUESTION_TYPES.map((k) => `questionType.${k}`),
    ...FILE_KINDS.flatMap((k) => [`fileKind.${k}`, `fileKindPlural.${k}`]),
    ...MILESTONES.map((m) => `celebrate.milestone${m}`),
    ...MILESTONE_KEYS.map((k) => `milestones.${k}`),
    ...MILESTONE_STATES.map((s) => `milestoneState.${s}`),
    ...WRAPUP_TASKS.map((task) => task.key),
    ...['wedding', 'task', 'payment', 'decision', 'appointment', 'hotel', 'event'].map((k) => `calendar.kind.${k}`),
    ...['guest', 'vendor', 'task', 'decision', 'schedule', 'appointment'].map((k) => `search.kind.${k}`),
    ...['daily', 'weekly'].map((k) => `reminderFrequency.${k}`),
    ...['paid', 'overdue', 'upcoming', 'void'].map((s) => `invoices.status.${s}`),
    ...INVOICE_PAYMENT_KINDS.map((k) => `invoices.kind.${k}`),
    ...INVOICE_PAYMENT_METHODS.map((m) => `invoices.method.${m}`),
    ...INVOICE_DISCOUNT_KINDS.map((k) => `invoices.discountKind.${k}`),
    ...['solo', 'professional', 'agency'].flatMap((p) => [
        `billing.plan.${p}`,
        `billing.planFor.${p}`,
        ...[1, 2, 3].map((n) => `billing.feature.${p}.${n}`)
    ]),
    ...PLAN_COMPARISON.flatMap(({ group, rows }) => [
        `billing.compare.group.${group}`,
        ...rows.map((row) => `billing.compare.row.${row.key}`)
    ]),
    ...['yes', 'no'].map((mark) => `billing.compare.${mark}`),
    ...['month', 'year'].flatMap((i) => [
        `billing.billed.${i}`,
        `billing.subscribe.${i}`,
        `billing.subscribeNamed.${i}`
    ]),
    ...['new', 'duplicate', 'invalid'].map((k) => `guestImport.status.${k}`),
    ...['existing', 'repeated'].map((k) => `guestImport.why.${k}`),
    ...VENDOR_AVAILABILITY.map((k) => `availability.${k}`),
    ...BOOKED_VENDOR_TASKS.map((task) => `vendorTasks.${task.key}`),
    ...INVOICE_CURRENCIES.map((code) => `currency.${code}`),
    ...BOOKED_VENDOR_TASKS.map((task) => `vendorTaskPrefs.task.${task.key}`),
    ...PROPOSAL_STATUSES.flatMap((k) => [
        `proposalStatus.${k}`,
        `proposals.mark.${k}`,
        `proposals.markNamed.${k}`,
        `proposals.marked.${k}`
    ]),
    ...['high', 'low'].map((p) => `priorityTag.${p}`),
    ...Object.keys(LAYOUT_FIXTURES).map((k) => `layoutKind.${k}`),
    ...LAYOUT_UNITS.map((u) => `layoutUnit.${u}`),
    ...LAYOUT_SHAPES.map((s) => `layoutShape.${s}`),
    ...['primary', 'secondary', 'accent'].map((f) => `field.${f}`),
    // Form fields named only in error summaries (partials/form-errors.ejs labels them field.<name>).
    ...[
        'starts_on',
        'reminder_days',
        'reminder_frequency',
        'remind_payments',
        'hold_until',
        'valid_until',
        'file_id',
        'trigger',
        'title_contains',
        'template_id'
    ].map((f) => `field.${f}`),
    ...AUTOMATION_TRIGGERS.flatMap((k) => [
        `automationTrigger.${k}`,
        `automations.summary.${k}`,
        `automations.summaryFiltered.${k}`
    ]),
    ...FEATURES.flatMap(({ key }) => ['title', 'body', 'alt'].map((part) => `landing.feature.${key}.${part}`)),
    ...COMING_NEXT.map((item) => `landing.coming.${item}`),
    ...OUTCOMES.flatMap((key) => ['title', 'body'].map((part) => `landing.outcome.${key}.${part}`)),
    ...SPREADSHEET_COMPARISON.flatMap((key) =>
        ['topic', 'sheets', 'app'].map((part) => `landing.compare.${key}.${part}`)
    ),
    ...Object.entries(LEGAL_SECTIONS).flatMap(([page, sections]) => [
        `meta.${page}`,
        `legal.${page}.title`,
        `legal.${page}.heading`,
        `legal.${page}.intro`,
        ...sections.flatMap((section) => ['heading', 'body'].map((part) => `legal.${page}.${section}.${part}`))
    ]),
    ...THEME_MODES.map((m) => `themeMode.${m}`),
    ...RSVP_EMAIL_MODES.map((m) => `notify.rsvpMode.${m}`),
    ...SCHEDULE_PHASES.map((phase) => `schedulePhase.${phase}`),
    // The menu (utils/nav.js) names its groups nav.group.<id> and its pages nav.<id>.
    ...['pinned', ...NAV_GROUPS.map((group) => group.id)].map((id) => `nav.group.${id}`),
    ...SETTINGS_SECTIONS.map((section) => `settingsSection.${section.id}`),
    // Menu group icons (utils/nav-icons.js) are named navIcons.<name> on Settings > Menu.
    ...NAV_ICON_NAMES.map((name) => `navIcons.${name}`),
    ...NAV_GROUPS.flatMap((group) => group.items.map((item) => `nav.${item.id}`)),
    ...PLANNER_PAYMENT_FILTERS.map((f) => `paymentsDue.filter.${f}`),
    ...LEAD_STAGES.map((stage) => `leads.stage.${stage}`),
    ...NOTIFY_KINDS.map((kind) => `notify.kind.${kind}`),
    ...SENT_EMAIL_KINDS.map((kind) => `emails.kind.${kind}`),
    ...EMAIL_LOG_STATUSES.map((status) => `emails.state.${status}`),
    ...TEMPLATE_KINDS.flatMap((k) =>
        ['kind', 'empty', 'count', 'countOne', 'namePlaceholder', 'saveHint', 'option', 'optionOne', 'addHint'].map(
            (part) => `templates.${part}.${k}`
        )
    )
];

describe('translations', () => {
    it('every language has exactly the same keys as English', () => {
        for (const [code, dictionary] of others)
            assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(en).sort(), code);
    });

    it('every key used in the code exists', () => {
        const missing = [...findUsedKeys(), ...dynamicKeys()].filter((key) => !(key in en));
        assert.deepEqual(missing, []);
    });

    it('no translation is unused', () => {
        const used = new Set([...findUsedKeys(), ...dynamicKeys()]);
        // field.* keys are looked up from error.field, which matches each form input's name.
        const unused = Object.keys(en).filter((key) => !used.has(key) && !key.startsWith('field.'));
        assert.deepEqual(unused, []);
    });

    it(`search descriptions (meta.*) are ${DESCRIPTION_LIMITS.min} to ${DESCRIPTION_LIMITS.max} characters in every language`, () => {
        const keys = Object.keys(en).filter((key) => key.startsWith('meta.'));
        assert.ok(keys.length >= 8, 'one per public page');
        for (const [code, dictionary] of [['en', en], ...others]) {
            for (const key of keys) {
                const { length } = dictionary[key];
                assert.ok(
                    length >= DESCRIPTION_LIMITS.min && length <= DESCRIPTION_LIMITS.max,
                    `${code} ${key}: ${length} characters`
                );
            }
        }
    });

    it('placeholders match between languages', () => {
        const placeholders = (text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        for (const [code, dictionary] of others) {
            for (const key of Object.keys(en)) {
                assert.deepEqual(placeholders(dictionary[key]), placeholders(en[key]), `${code} ${key}`);
            }
        }
    });

    it('*emphasis* marks match between languages (headings turn them into <em>)', () => {
        const stars = (text) => (text.match(/\*/g) || []).length;
        for (const [code, dictionary] of others) {
            for (const key of Object.keys(en)) assert.equal(stars(dictionary[key]), stars(en[key]), `${code} ${key}`);
        }
    });

    it('[words](place:id) marks name known places, and every language marks the same ones', () => {
        const places = (text) => [...text.matchAll(PLACE_MARK)].map((m) => m[2]).sort();
        for (const [code, dictionary] of Object.entries(DICTIONARIES)) {
            for (const [key, text] of Object.entries(dictionary)) {
                for (const id of places(text)) assert.ok(PLACES[id], `${code} ${key}: unknown place ${id}`);
                if (code !== 'en') assert.deepEqual(places(text), places(en[key]), `${code} ${key}`);
                assert.doesNotMatch(text.replace(PLACE_MARK, ''), /\]\(place:/, `${code} ${key}: broken mark`);
            }
        }
    });

    it('a message that sends people to a page marks it, so views can make it a link', () => {
        // Emails (no signed-in page around them) and legal text are left as plain words.
        const plainOnPurpose = new Set([
            'legal.privacy.rights.body',
            'legal.privacy.use.body',
            'reminders.settings',
            'notify.footer',
            'notify.paymentFailedBody'
        ]);
        const namesPlace = /\b(in|from|on the|under|at) (Settings|the [A-Z]\w* page|[A-Z]\w* page)\b/;
        const unmarked = Object.entries(en)
            .filter(([key, text]) => !plainOnPurpose.has(key) && namesPlace.test(text.replace(PLACE_MARK, '')))
            .map(([key]) => key);
        assert.deepEqual(unmarked, [], 'mark the place: [Settings](place:settings-…), see src/utils/places.js');
    });

    it('translations contain no HTML (views escape them, so markup would show as text)', () => {
        for (const [code, dictionary] of Object.entries(DICTIONARIES)) {
            for (const [key, text] of Object.entries(dictionary)) assert.doesNotMatch(text, /[<>]/, `${code} ${key}`);
        }
    });

    it('translate fills placeholders and falls back to English, then the key', () => {
        assert.equal(translate('es', 'guests.added', { name: 'Ana' }), 'Se agregó a Ana.');
        assert.equal(translate('de', 'nav.budget'), 'Budget');
        assert.equal(translate('fr', 'guests.added', { name: 'Ana' }), 'Ana ajouté.');
        assert.equal(translate('pt', 'guests.added', { name: 'Ana' }), 'Ana adicionado.');
        assert.equal(translate('en', 'no.such.key'), 'no.such.key');
        assert.equal(translate('en', 'guests.added'), '{name} added.');
    });

    it('languageFromHeader picks the first supported language', () => {
        assert.equal(languageFromHeader('es-MX,es;q=0.9,en;q=0.8'), 'es');
        assert.equal(languageFromHeader('de-DE,it'), 'en');
        assert.equal(languageFromHeader('fr-CA,fr;q=0.9'), 'fr');
        assert.equal(languageFromHeader('pt-PT'), 'pt', 'European Portuguese gets the Brazilian translation');
        assert.equal(languageFromHeader(undefined), 'en');
    });
});
