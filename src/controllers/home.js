import {
    AGENCY_SEATS,
    FOUNDING_DISCOUNT_PCT,
    FOUNDING_SPOTS,
    PLAN_PRICES_USD,
    PLANS,
    TRIAL_DAYS
} from '../constants.js';
import { countFoundingSpotsLeft } from '../models/founding.js';
import { planComparison } from '../utils/billing.js';

/** Screenshots shown on the landing page (public/images, made by scripts/screenshots.cjs). */
const FEATURES = Object.freeze([
    { key: 'dashboard', image: '/images/landing-planner.jpg' },
    { key: 'decisions', image: '/images/landing-decisions.jpg' },
    { key: 'schedule', image: '/images/landing-schedule.jpg' },
    { key: 'seating', image: '/images/landing-seating.jpg' },
    { key: 'budget', image: '/images/landing-budget.jpg' }
]);

/** What a planner gets out of it, shown right under the hero (landing.outcome.<key>.title/body). */
const OUTCOMES = Object.freeze(['answers', 'deadlines', 'clients']);

/** Rows of the landing page's "spreadsheets or Forever Planner" table (CLD-032), each a `landing.compare.<key>.*` set. */
const SPREADSHEET_COMPARISON = Object.freeze(['rsvps', 'money', 'weddings', 'sharing', 'dayOf']);

/**
 * Planned features the landing page lists under "Coming next" (none right now: custom fields and
 * templates shipped). Plans live in notes/notes.md and notes/actions.md; list one here only once it is approved.
 */
const COMING_NEXT = Object.freeze([]);

/**
 * The public landing page for visitors who are not signed in. Signed-in users fall through to
 * the dashboard route that follows.
 * @type {import('express').RequestHandler}
 */
const showLanding = async (req, res, next) => {
    if (req.session.user) return next();
    res.render('landing', {
        title: req.t('landing.title'),
        description: req.t('meta.home'),
        spotsLeft: await countFoundingSpotsLeft(),
        foundingSpots: FOUNDING_SPOTS,
        discountPct: FOUNDING_DISCOUNT_PCT,
        features: FEATURES,
        comingNext: COMING_NEXT,
        outcomes: OUTCOMES,
        spreadsheetComparison: SPREADSHEET_COMPARISON,
        plans: PLANS.map((plan) => ({ plan, prices: PLAN_PRICES_USD[plan] })),
        comparison: planComparison(),
        trialDays: TRIAL_DAYS,
        agencySeats: AGENCY_SEATS
    });
};

export { showLanding, FEATURES, COMING_NEXT, OUTCOMES, SPREADSHEET_COMPARISON };
