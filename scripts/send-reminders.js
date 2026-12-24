/**
 * Sends today's reminder emails (see src/services/reminders.js), then the trial-ending notices
 * (src/services/notifications.js runTrialNotices; each trial gets one), then the daily RSVP summaries
 * (runRsvpDigests, CLD-050), then deletes email log
 * rows older than EMAIL_LOG_RETENTION_MONTHS (CLD-057), then checks how every email of the last day
 * ended (CLD-059): it fails when sending keeps failing, or when production has no SMTP, so Render's
 * failure notification tells the owner (ENG-013).
 * Run it once a day from a scheduler, e.g. a Render Cron Job: `npm run reminders`.
 * Running it again on the same day sends nothing new. Needs the same DB_URL, SESSION_SECRET and
 * APP_URL as the web service, plus APP_TIME_ZONE and the SMTP_* settings.
 */
import { EMAIL_ALARM_WINDOW_HOURS, EMAIL_LOG_RETENTION_MONTHS } from '../src/constants.js';
import { pool } from '../src/models/db.js';
import { countRecentEmailOutcomes, purgeOldEmailLogs } from '../src/models/email-log.js';
import { isEmailConfigured } from '../src/services/email.js';
import { emailDeliveryReport } from '../src/utils/email-delivery.js';
import { exitCodeFor, reminderConfigProblems } from '../src/services/reminder-config.js';
import { runRsvpDigests, runTrialNotices } from '../src/services/notifications.js';
import { runReminders } from '../src/services/reminders.js';
import { todayIso } from '../src/utils/today.js';

try {
    const problems = reminderConfigProblems(process.env);
    if (problems.length > 0) {
        console.error(`Reminders not sent: set ${problems.join(' and ')} (the same values as the web service).`);
        process.exitCode = 1;
    } else {
        const today = todayIso();
        const result = await runReminders({ today });
        if (result.configured) {
            console.info(
                `Reminders for ${today}: ${result.sent} sent, ${result.skipped} with nothing due, ${result.failed} failed.`
            );
        }
        const trials = await runTrialNotices();
        if (trials.configured) console.info(`Trial notices: ${trials.sent} sent, ${trials.failed} failed.`);
        const digests = await runRsvpDigests();
        if (digests.configured) console.info(`RSVP summaries: ${digests.sent} sent, ${digests.failed} failed.`);
        // Runs even without SMTP: old rows go whether or not anything is sent today.
        console.info(
            `Email log: ${await purgeOldEmailLogs(today)} rows older than ${EMAIL_LOG_RETENTION_MONTHS} months deleted.`
        );
        const delivery = emailDeliveryReport(await countRecentEmailOutcomes(EMAIL_ALARM_WINDOW_HOURS));
        console.info(
            `Email delivery, last ${EMAIL_ALARM_WINDOW_HOURS} hours: ${delivery.sent} sent, ${delivery.failed} failed, ${delivery.pending} unfinished.`
        );
        if (delivery.alarm) {
            console.error(`Email sending is failing: ${delivery.failures.join('; ')}. Check the SMTP_* settings.`);
        }
        // Production with no SMTP sends no invites, RSVP or invoice emails at all: worth an alert.
        const isProduction = (process.env.NODE_ENV?.toLowerCase() || 'production') === 'production';
        const smtpMissing = isProduction && !isEmailConfigured();
        if (smtpMissing) console.error('Email is off in production: set SMTP_HOST and the other SMTP_* settings.');
        process.exitCode = Math.max(
            exitCodeFor(result),
            exitCodeFor(trials),
            exitCodeFor(digests),
            delivery.alarm || smtpMissing ? 1 : 0
        );
    }
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
