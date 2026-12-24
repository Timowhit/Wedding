import { ACTIVITY_SECTIONS, ACTIVITY_SETTINGS_KEYS, ACTIVITY_SKIPPED_KEYS } from '../constants.js';
import { recordActivity } from '../models/activity.js';

/**
 * The change a request made to its wedding, read from the success message it set, or null.
 * Only messages from the wedding's own sections count: personal pages (settings, templates,
 * library, time) never reach the log, and neither do messages that changed nothing (skipped
 * keys, or a `count` of 0). Changes to the wedding's details, members and invites count only on
 * routes that opt in (`req.logsWeddingSettings`), and without their values (emails).
 * @param {import('express').Request} req
 * @returns {{key: string, vars: object}|null}
 */
const loggedChange = (req) => {
    const flash = req.session?.flash;
    if (!req.wedding || !req.session?.user || !flash) return null;
    // Named one by one, so "invite created, copy the link" (an info message) counts too.
    if (flash.key in ACTIVITY_SETTINGS_KEYS) return req.logsWeddingSettings ? { key: flash.key, vars: {} } : null;
    if (flash.type !== 'success') return null;
    const section = flash.key.split('.')[0];
    if (!(section in ACTIVITY_SECTIONS) || ACTIVITY_SKIPPED_KEYS.includes(flash.key)) return null;
    // "0 songs removed" and the like: a count of nothing means nothing changed.
    if (flash.vars?.count === 0) return null;
    return { key: flash.key, vars: flash.vars ?? {} };
};

/**
 * Builds the middleware that records each successful change to a wedding in its activity log, just before the redirect
 * that follows it (post/redirect/get), so the log is written before the next page loads. A
 * failed write is reported and never blocks the change itself.
 * @param {{record?: Function}} [options] - record: the write (recordActivity), injectable for tests.
 * @returns {import('express').RequestHandler}
 */
const activityLogger =
    ({ record = recordActivity } = {}) =>
    (req, res, next) => {
        if (req.method !== 'POST') return next();
        const redirect = res.redirect.bind(res);
        res.redirect = (...args) => {
            const change = loggedChange(req);
            if (!change) return redirect(...args);
            record(req.wedding.id, {
                userId: req.session.user.id,
                actorName: req.session.user.name,
                ...change
            })
                .catch((error) => console.error('Activity log write failed:', error.code ?? error.message))
                .then(() => redirect(...args))
                // A redirect that fails now is an ordinary request error, not an unhandled rejection.
                .catch((error) => req.next(error));
        };
        next();
    };

const logActivity = activityLogger();

/**
 * Marks a route whose changes to the wedding's details, members or invites go in its activity log
 * (ACTIVITY_SETTINGS_KEYS). Account pages that set the same messages, such as the agency's
 * invites, leave it off, so they never reach the open wedding's log.
 * @type {import('express').RequestHandler}
 */
const logWeddingSettings = (req, res, next) => {
    req.logsWeddingSettings = true;
    next();
};

export { logActivity, activityLogger, loggedChange, logWeddingSettings };
