import { SENT_EMAIL_KINDS, SENT_EMAILS_SHOWN } from '../constants.js';
import { findWeddingEmails } from '../models/email-log.js';
import { dayIso, timeOfDay, weddingTimeZone } from '../utils/today.js';

// Kinds of email the log records about a wedding; anything else shows a generic label.
const KNOWN_KINDS = new Set(SENT_EMAIL_KINDS);

/**
 * GET /emails: the emails the app sent about the active wedding, newest first (CLD-050). Only the
 * wedding's owner and, in a planner wedding, the planner's team reach it (requireEmailLogReader).
 */
const showSentEmails = async (req, res) => {
    const timeZone = weddingTimeZone(req.wedding);
    const emails = await findWeddingEmails(req.wedding.id, SENT_EMAILS_SHOWN);
    res.render('emails', {
        title: req.t('emails.title'),
        shown: SENT_EMAILS_SHOWN,
        emails: emails.map((email) => ({
            to: email.to_email,
            status: email.status,
            kindKey: `emails.kind.${KNOWN_KINDS.has(email.kind) ? email.kind : 'other'}`,
            day: dayIso(email.created_at, timeZone),
            time: timeOfDay(email.created_at, timeZone)
        }))
    });
};

export { showSentEmails };
