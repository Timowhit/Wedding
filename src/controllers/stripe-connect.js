import { findConnectedAccount, saveConnectedAccount, setChargesEnabled } from '../models/stripe-connect.js';
import { ServiceError } from '../services/http.js';
import {
    createAccountLink,
    createConnectedAccount,
    isConnectConfigured,
    retrieveConnectedAccount
} from '../services/stripe.js';
import { appUrl } from '../utils/app-url.js';
import { setFlash } from '../utils/flash.js';

/**
 * Online invoice payments, step one (CLD-033): a planner connects their own Stripe account from
 * Settings > Your business. Stripe's hosted pages collect identity and bank details; the app keeps
 * only the account id and whether it can take payments, read back from Stripe by id.
 */

const BUSINESS_CARD = 'business';

/** Back to the business card on Settings, opened, with or without JavaScript. */
const backToBusiness = (req, res) => {
    req.session.settingsCard = BUSINESS_CARD;
    res.redirect(`/settings#card-${BUSINESS_CARD}`);
};

/** A Stripe failure never breaks Settings: the planner is told to try again, and only the reason is logged. */
const connectFailed = (req, res, error) => {
    if (!(error instanceof ServiceError)) throw error;
    console.warn(`Stripe Connect request failed (${error.reason})`);
    setFlash(req, 'error', 'onlinePayments.unavailable');
    backToBusiness(req, res);
};

const onboardingLink = (req, accountId) =>
    createAccountLink(accountId, {
        refreshUrl: `${appUrl(req)}/settings/payments/refresh`,
        returnUrl: `${appUrl(req)}/settings/payments/return`
    });

/** POST /settings/payments/connect: creates the planner's account once, then opens Stripe's onboarding. */
const processConnect = async (req, res) => {
    if (!isConnectConfigured()) {
        setFlash(req, 'error', 'onlinePayments.notConfigured');
        return backToBusiness(req, res);
    }
    const user = req.session.user;
    try {
        let { accountId } = await findConnectedAccount(user.id);
        if (!accountId) {
            accountId = await saveConnectedAccount(
                user.id,
                await createConnectedAccount({ userId: user.id, email: user.email })
            );
        }
        return res.redirect(303, await onboardingLink(req, accountId));
    } catch (error) {
        return connectFailed(req, res, error);
    }
};

/** GET /settings/payments/refresh: Stripe sends the planner here when an onboarding link expired. */
const showRefresh = async (req, res) => {
    const { accountId } = await findConnectedAccount(req.session.user.id);
    if (!accountId || !isConnectConfigured()) return backToBusiness(req, res);
    try {
        return res.redirect(303, await onboardingLink(req, accountId));
    } catch (error) {
        return connectFailed(req, res, error);
    }
};

/**
 * GET /settings/payments/return: back from Stripe. Whether the account can take payments is read
 * from Stripe by the planner's own account id, never from the URL.
 */
const showReturn = async (req, res) => {
    const userId = req.session.user.id;
    const { accountId } = await findConnectedAccount(userId);
    if (!accountId || !isConnectConfigured()) return backToBusiness(req, res);
    try {
        const account = await retrieveConnectedAccount(accountId);
        await setChargesEnabled(userId, accountId, account.chargesEnabled);
        setFlash(
            req,
            account.chargesEnabled ? 'success' : 'info',
            account.chargesEnabled ? 'onlinePayments.ready' : 'onlinePayments.incomplete'
        );
        return backToBusiness(req, res);
    } catch (error) {
        return connectFailed(req, res, error);
    }
};

export { processConnect, showRefresh, showReturn };
