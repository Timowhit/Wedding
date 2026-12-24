import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
    AGENCY_SEATS,
    MAX_FILE_MB,
    MAX_WEDDING_FILES_MB,
    PLAN_COMPARISON,
    PLAN_FEATURES,
    PLANS
} from '../../src/constants.js';
import {
    foundingDiscountPct,
    foundingTrialDays,
    hasFeature,
    planAccess,
    planComparison
} from '../../src/utils/billing.js';
import { verifyStripeSignature } from '../../src/services/stripe.js';

const NOW = Date.parse('2027-01-10T12:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const planner = (fields = {}) => ({
    isPlanner: true,
    trialEndsAt: new Date(NOW + 3 * DAY).toISOString(),
    plan: null,
    subscriptionStatus: null,
    ...fields
});

describe('founding free days at Checkout (CLD-105)', () => {
    it('gives 30 days on a founding planner’s first Professional subscription only', () => {
        assert.equal(foundingTrialDays({ foundingNumber: 7, subscriptionId: null }, 'professional'), 30);
        assert.equal(foundingTrialDays({ foundingNumber: 7, subscriptionId: null }, 'solo'), null);
        assert.equal(foundingTrialDays({ foundingNumber: 7, subscriptionId: null }, 'agency'), null);
        assert.equal(foundingTrialDays({ foundingNumber: null, subscriptionId: null }, 'professional'), null);
        assert.equal(foundingTrialDays({ foundingNumber: 7, subscriptionId: 'sub_old' }, 'professional'), null);
        assert.equal(foundingTrialDays(undefined, 'professional'), null);
    });
});

describe('founding discounts', () => {
    it('gives 40% to the first 20, 30% to the next 30 and 20% to the next 50', () => {
        assert.equal(foundingDiscountPct(1), 40);
        assert.equal(foundingDiscountPct(20), 40);
        assert.equal(foundingDiscountPct(21), 30);
        assert.equal(foundingDiscountPct(50), 30);
        assert.equal(foundingDiscountPct(51), 20);
        assert.equal(foundingDiscountPct(100), 20);
        assert.equal(foundingDiscountPct(101), 0);
        assert.equal(foundingDiscountPct(null), 0);
    });
});

describe('plan access', () => {
    it('leaves couples alone', () => {
        const access = planAccess({ isPlanner: false }, { configured: true, now: NOW });
        assert.equal(access.status, 'couple');
        assert.equal(access.canWrite, true);
    });

    it('gives a planner in their trial Professional features, with the days left', () => {
        const access = planAccess(planner(), { configured: true, now: NOW });
        assert.equal(access.status, 'trial');
        assert.equal(access.canWrite, true);
        assert.equal(access.daysLeft, 3);
        assert.equal(hasFeature(access, 'leads'), true);
    });

    it('makes planner features read-only once the trial ends without a subscription', () => {
        const access = planAccess(planner({ trialEndsAt: new Date(NOW - DAY).toISOString() }), {
            configured: true,
            now: NOW
        });
        assert.equal(access.status, 'lapsed');
        assert.equal(access.canWrite, false);
        assert.equal(hasFeature(access, 'leads'), false);
    });

    it('follows the subscription: active and past due can write, canceled cannot', () => {
        const ended = { trialEndsAt: new Date(NOW - DAY).toISOString() };
        const active = planAccess(planner({ ...ended, plan: 'solo', subscriptionStatus: 'active' }), {
            configured: true,
            now: NOW
        });
        assert.equal(active.status, 'active');
        assert.equal(active.plan, 'solo');
        assert.equal(hasFeature(active, 'leads'), false, 'Solo has no lead pipeline');

        const pastDue = planAccess(planner({ ...ended, plan: 'agency', subscriptionStatus: 'past_due' }), {
            configured: true,
            now: NOW
        });
        assert.equal(pastDue.status, 'past_due');
        assert.equal(pastDue.canWrite, true);
        assert.equal(hasFeature(pastDue, 'leads'), true);

        const canceled = planAccess(planner({ ...ended, plan: 'professional', subscriptionStatus: 'canceled' }), {
            configured: true,
            now: NOW
        });
        assert.equal(canceled.status, 'lapsed');
        assert.equal(canceled.canWrite, false);
    });

    it('treats a live subscription on an unknown price as Solo, not as lapsed', () => {
        const access = planAccess(
            planner({ trialEndsAt: new Date(NOW - DAY).toISOString(), subscriptionStatus: 'active' }),
            { configured: true, now: NOW }
        );
        assert.equal(access.status, 'active');
        assert.equal(access.plan, 'solo');
        assert.equal(access.canWrite, true);
    });

    it('never locks anyone out while billing is not set up', () => {
        const access = planAccess(planner({ trialEndsAt: new Date(NOW - DAY).toISOString() }), {
            configured: false,
            now: NOW
        });
        assert.equal(access.status, 'free');
        assert.equal(access.canWrite, true);
        assert.equal(hasFeature(access, 'leads'), true);
    });
});

describe('plan access through a planning company (Agency)', () => {
    const ended = { trialEndsAt: new Date(NOW - DAY).toISOString() };
    const company = (adminPlan, adminStatus, role = 'planner') => ({
        id: 'a',
        name: 'Co',
        role,
        adminPlan,
        adminStatus
    });
    const access = (fields) => planAccess(planner(fields), { configured: true, now: NOW });

    it('covers a planner whose own trial ended while the administrator pays for Agency', () => {
        const covered = access({ ...ended, agency: company('agency', 'active') });
        assert.deepEqual(covered, {
            status: 'active',
            plan: 'agency',
            canWrite: true,
            daysLeft: null,
            source: 'agency'
        });
        assert.equal(hasFeature(covered, 'team'), true);
        assert.equal(hasFeature(covered, 'leads'), true);
    });

    it('beats a planner’s own Solo, Professional or trial, since Agency is the top plan', () => {
        for (const own of [
            { plan: 'solo', subscriptionStatus: 'active' },
            { plan: 'professional', subscriptionStatus: 'active' },
            {}
        ]) {
            const result = access({ ...own, agency: company('agency', 'active') });
            assert.equal(result.plan, 'agency');
            assert.equal(result.source, 'agency');
        }
    });

    it('keeps the administrator’s own Agency subscription as their own', () => {
        const admin = access({
            ...ended,
            plan: 'agency',
            subscriptionStatus: 'active',
            agency: company('agency', 'active', 'admin')
        });
        assert.equal(admin.source, 'own');
        assert.equal(admin.plan, 'agency');
    });

    it('covers nobody when the administrator’s plan is not Agency or has ended', () => {
        for (const [plan, status] of [
            ['professional', 'active'],
            ['agency', 'canceled'],
            ['agency', 'unpaid'],
            ['agency', null],
            [null, 'active']
        ]) {
            const result = access({ ...ended, agency: company(plan, status) });
            assert.equal(result.status, 'lapsed', `${plan} ${status}`);
            assert.equal(result.canWrite, false);
            assert.equal(hasFeature(result, 'team'), false);
        }
        const ownSolo = access({
            ...ended,
            plan: 'solo',
            subscriptionStatus: 'active',
            agency: company('agency', 'canceled')
        });
        assert.equal(ownSolo.plan, 'solo', 'falls back to their own plan');
    });

    it('passes on a past-due company plan as past due, still writable', () => {
        const result = access({ ...ended, agency: company('agency', 'past_due') });
        assert.equal(result.status, 'past_due');
        assert.equal(result.canWrite, true);
    });

    it('changes nothing for couples or when billing is off', () => {
        const agency = company('agency', 'active');
        assert.equal(planAccess({ isPlanner: false, agency }, { configured: true, now: NOW }).status, 'couple');
        assert.equal(planAccess(planner({ agency }), { configured: false, now: NOW }).status, 'free');
    });

    it('gates team features to Agency only, and says so on the pricing pages', () => {
        assert.deepEqual(PLAN_FEATURES.team, ['agency']);
        const pro = access({ plan: 'professional', subscriptionStatus: 'active' });
        assert.equal(hasFeature(pro, 'team'), false);
        assert.equal(hasFeature(access({}), 'team'), false, 'the trial is Professional');
    });
});

describe('plan comparison on the pricing pages', () => {
    const rows = planComparison().flatMap((group) => group.rows);
    const row = (key) => rows.find((r) => r.key === key);
    const active = (plan) =>
        planAccess(planner({ plan, subscriptionStatus: 'active' }), { configured: true, now: NOW });

    it('marks a gated row exactly where hasFeature lets an active subscriber use it', () => {
        for (const { key, feature } of PLAN_COMPARISON.flatMap((group) => group.rows).filter((r) => r.feature)) {
            for (const plan of PLANS) {
                assert.equal(row(key).plans[plan] === 'yes', hasFeature(active(plan), feature), `${key} on ${plan}`);
            }
        }
        assert.deepEqual(row('leads').plans, { solo: 'no', professional: 'yes', agency: 'yes' });
        assert.deepEqual(row('inquiryForm').plans, { solo: 'no', professional: 'yes', agency: 'yes' });
    });

    it('lists every gated feature, so a new gate cannot be left off the pricing pages', () => {
        const listed = new Set(PLAN_COMPARISON.flatMap((group) => group.rows).map((r) => r.feature));
        for (const feature of Object.keys(PLAN_FEATURES)) assert.ok(listed.has(feature), feature);
    });

    it('never names a feature PLAN_FEATURES does not know', () => {
        for (const r of PLAN_COMPARISON.flatMap((group) => group.rows).filter((x) => x.feature)) {
            assert.ok(Object.hasOwn(PLAN_FEATURES, r.feature), r.key);
        }
    });

    it('marks every team row as Agency only, and ungated rows on every plan', () => {
        // All three team features are built (CLD-018 releases 1 to 3), so they follow PLAN_FEATURES.team.
        assert.deepEqual(row('workload').plans, { solo: 'no', professional: 'no', agency: 'yes' });
        assert.ok(
            rows.every((r) => PLANS.every((plan) => r.plans[plan] !== 'soon')),
            'nothing is coming soon'
        );
        assert.deepEqual(row('sharedWeddings').plans, { solo: 'no', professional: 'no', agency: 'yes' });
        assert.deepEqual(row('teamAccounts').plans, { solo: 'no', professional: 'no', agency: 'yes' });
        assert.deepEqual(row('teamAccounts').vars, { seats: AGENCY_SEATS });
        assert.deepEqual(row('library').plans, { solo: 'yes', professional: 'yes', agency: 'yes' });
        // Invoices are Professional and Agency (CLD-056, owner decision 2026-12-07).
        assert.deepEqual(row('invoices').plans, { solo: 'no', professional: 'yes', agency: 'yes' });
        assert.ok(rows.every((r) => PLANS.every((plan) => ['yes', 'no', 'soon'].includes(r.plans[plan]))));
    });

    it('fills the file row from the real upload limits', () => {
        assert.deepEqual(row('files').vars, { fileMb: MAX_FILE_MB, weddingMb: MAX_WEDDING_FILES_MB });
    });
});

describe('Stripe webhook signatures', () => {
    const secret = 'whsec_test';
    const body = '{"id":"evt_1"}';
    const sign = (timestamp, payload = body, key = secret) =>
        createHmac('sha256', key).update(`${timestamp}.${payload}`).digest('hex');
    const nowSeconds = Math.floor(NOW / 1000);

    it('accepts a fresh signature made with the secret', () => {
        const header = `t=${nowSeconds},v1=${sign(nowSeconds)}`;
        assert.equal(verifyStripeSignature(body, header, secret, NOW), true);
    });

    it('accepts any one matching v1 among several (during secret rotation)', () => {
        const header = `t=${nowSeconds},v1=${sign(nowSeconds, body, 'old')},v1=${sign(nowSeconds)}`;
        assert.equal(verifyStripeSignature(body, header, secret, NOW), true);
    });

    it('refuses a changed body, a wrong secret, an old timestamp or a missing header', () => {
        const header = `t=${nowSeconds},v1=${sign(nowSeconds)}`;
        assert.equal(verifyStripeSignature('{"id":"evt_2"}', header, secret, NOW), false);
        assert.equal(
            verifyStripeSignature(body, `t=${nowSeconds},v1=${sign(nowSeconds, body, 'x')}`, secret, NOW),
            false
        );
        const old = nowSeconds - 600;
        assert.equal(verifyStripeSignature(body, `t=${old},v1=${sign(old)}`, secret, NOW), false);
        assert.equal(verifyStripeSignature(body, '', secret, NOW), false);
        assert.equal(verifyStripeSignature(body, header, '', NOW), false);
    });
});
