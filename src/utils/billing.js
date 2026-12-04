import { FOUNDING_TIERS, PLAN_FEATURES, WRITABLE_SUBSCRIPTION_STATUSES } from '../constants.js';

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
 * What a person may do with planner features right now. Couples are never limited; a planner
 * writes while in the trial or with a live subscription, and reads only otherwise (nothing is
 * deleted). Without billing configured, nobody is limited.
 * @param {{isPlanner: boolean, trialEndsAt?: string|Date|null, plan?: string|null, subscriptionStatus?: string|null}} user
 * @param {{configured: boolean, now?: number}} options
 * @returns {{status: 'couple'|'free'|'trial'|'active'|'past_due'|'lapsed', plan: string|null, canWrite: boolean, daysLeft: number|null}}
 */
const planAccess = (user, { configured, now = Date.now() }) => {
    if (!user?.isPlanner) return { status: 'couple', plan: null, canWrite: true, daysLeft: null };
    if (!configured) return { status: 'free', plan: null, canWrite: true, daysLeft: null };
    if (WRITABLE_SUBSCRIPTION_STATUSES.includes(user.subscriptionStatus)) {
        const status = user.subscriptionStatus === 'past_due' ? 'past_due' : 'active';
        // A paying planner on a price the app has no setting for (an old or custom price) gets Solo.
        return { status, plan: user.plan ?? FALLBACK_PLAN, canWrite: true, daysLeft: null };
    }
    const trialEnd = user.trialEndsAt ? new Date(user.trialEndsAt).getTime() : 0;
    if (trialEnd > now) {
        return {
            status: 'trial',
            plan: TRIAL_PLAN,
            canWrite: true,
            daysLeft: Math.ceil((trialEnd - now) / MS_PER_DAY)
        };
    }
    return { status: 'lapsed', plan: user.plan ?? null, canWrite: false, daysLeft: null };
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

export { foundingDiscountPct, planAccess, hasFeature };
