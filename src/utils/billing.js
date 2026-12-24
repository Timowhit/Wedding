import {
    FOUNDING_TIERS,
    FOUNDING_TRIAL_DAYS,
    PLAN_COMPARISON,
    PLAN_FEATURES,
    PLANS,
    WRITABLE_SUBSCRIPTION_STATUSES
} from '../constants.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
// A trial gives Professional features.
const TRIAL_PLAN = 'professional';
const FALLBACK_PLAN = 'solo';

/**
 * The lifetime discount for a founding number (40% for 1-20, 30% for 21-50, 20% for 51-100).
 * @param {number|null|undefined} number
 * @returns {number} Percent off; 0 without a founding number or past the last tier.
 */
const foundingDiscountPct = (number) => {
    if (!Number.isInteger(number) || number < 1) return 0;
    return FOUNDING_TIERS.find((tier) => number <= tier.upTo)?.pct ?? 0;
};

/**
 * Free days Stripe Checkout gives a founding planner's first Professional subscription (CLD-105).
 * Only once: a planner who ever had a subscription (Stripe's id stays saved after it ends) gets none.
 * @param {{foundingNumber?: number|null, subscriptionId?: string|null}} user - The session user.
 * @param {string} plan - The plan being bought.
 * @returns {number|null} FOUNDING_TRIAL_DAYS, or null for no free days.
 */
const foundingTrialDays = (user, plan) =>
    Number.isInteger(user?.foundingNumber) && !user.subscriptionId && plan === 'professional'
        ? FOUNDING_TRIAL_DAYS
        : null;

/** A planner's access from their own subscription or trial alone. */
const ownPlanAccess = (user, now) => {
    if (WRITABLE_SUBSCRIPTION_STATUSES.includes(user.subscriptionStatus)) {
        const status = user.subscriptionStatus === 'past_due' ? 'past_due' : 'active';
        // A paying planner on a price the app has no setting for (an old or custom price) gets Solo.
        return { status, plan: user.plan ?? FALLBACK_PLAN, canWrite: true, daysLeft: null, source: 'own' };
    }
    const trialEnd = user.trialEndsAt ? new Date(user.trialEndsAt).getTime() : 0;
    if (trialEnd > now) {
        return {
            status: 'trial',
            plan: TRIAL_PLAN,
            canWrite: true,
            daysLeft: Math.ceil((trialEnd - now) / MS_PER_DAY),
            source: 'own'
        };
    }
    return { status: 'lapsed', plan: user.plan ?? null, canWrite: false, daysLeft: null, source: 'own' };
};

/**
 * Whether a planning company's Agency subscription covers its planners right now: the
 * administrator pays for Agency and Stripe still counts the subscription as live.
 * @param {{adminPlan?: string|null, adminStatus?: string|null}|null|undefined} agency - From the session user.
 * @returns {boolean}
 */
const agencyCovers = (agency) =>
    Boolean(agency) && agency.adminPlan === 'agency' && WRITABLE_SUBSCRIPTION_STATUSES.includes(agency.adminStatus);

/**
 * What a person may do with planner features right now. Couples are never limited; a planner
 * writes while in the trial or with a live subscription, and reads only otherwise (nothing is
 * deleted). A planner in a planning company whose administrator pays for Agency gets Agency
 * through it (`source: 'agency'`), since Agency is the top plan. Without billing configured,
 * nobody is limited.
 * @param {{isPlanner: boolean, trialEndsAt?: string|Date|null, plan?: string|null, subscriptionStatus?: string|null, agency?: {adminPlan?: string|null, adminStatus?: string|null}|null}} user
 * @param {{configured: boolean, now?: number}} options
 * @returns {{status: 'couple'|'free'|'trial'|'active'|'past_due'|'lapsed', plan: string|null, canWrite: boolean, daysLeft: number|null, source: 'own'|'agency'|null}}
 */
const planAccess = (user, { configured, now = Date.now() }) => {
    if (!user?.isPlanner) return { status: 'couple', plan: null, canWrite: true, daysLeft: null, source: null };
    if (!configured) return { status: 'free', plan: null, canWrite: true, daysLeft: null, source: null };
    const own = ownPlanAccess(user, now);
    if (own.plan === 'agency' && own.canWrite) return own;
    if (agencyCovers(user.agency)) {
        const status = user.agency.adminStatus === 'past_due' ? 'past_due' : 'active';
        return { status, plan: 'agency', canWrite: true, daysLeft: null, source: 'agency' };
    }
    return own;
};

/**
 * Whether the access includes a feature that needs more than Solo (see PLAN_FEATURES).
 * @param {ReturnType<typeof planAccess>} access
 * @param {keyof typeof PLAN_FEATURES} feature
 * @returns {boolean}
 */
const hasFeature = (access, feature) => {
    if (access.status === 'couple' || access.status === 'free') return true;
    if (!access.canWrite) return false;
    return PLAN_FEATURES[feature]?.includes(access.plan) ?? false;
};

/**
 * Whether one plan includes one comparison row: from PLAN_FEATURES for a gated feature, so the
 * pricing pages can never promise more (or less) than requireFeature allows.
 * @param {{feature?: string, comingSoon?: readonly string[]}} row A PLAN_COMPARISON row.
 * @param {string} plan One of PLANS.
 * @returns {'yes'|'no'|'soon'}
 */
const planIncludes = (row, plan) => {
    if (row.comingSoon) return row.comingSoon.includes(plan) ? 'soon' : 'no';
    if (row.feature) return PLAN_FEATURES[row.feature]?.includes(plan) ? 'yes' : 'no';
    return 'yes';
};

/**
 * The pricing pages' comparison of plans: each group's rows with what every plan gets.
 * @returns {{group: string, rows: {key: string, vars: object, plans: Record<string, 'yes'|'no'|'soon'>}[]}[]}
 */
const planComparison = () =>
    PLAN_COMPARISON.map(({ group, rows }) => ({
        group,
        rows: rows.map((row) => ({
            key: row.key,
            vars: row.vars ?? {},
            plans: Object.fromEntries(PLANS.map((plan) => [plan, planIncludes(row, plan)]))
        }))
    }));

export { foundingDiscountPct, foundingTrialDays, agencyCovers, planAccess, hasFeature, planIncludes, planComparison };
