/**
 * Sends today's reminder emails (see src/services/reminders.js), then the trial-ending notices
 * (src/services/notifications.js runTrialNotices; each trial gets one), then the daily RSVP summaries
 * (runRsvpDigests, CLD-050), then deletes email log
 * rows older than EMAIL_LOG_RETENTION_MONTHS (CLD-057).
 * Run it once a day from a scheduler, e.g. a Render Cron Job: `npm run reminders`.
 * Running it again on the same day sends nothing new. Needs the same DB_URL, SESSION_SECRET and
 * APP_URL as the web service, plus APP_TIME_ZONE and the SMTP_* settings.
 */
import { EMAIL_LOG_RETENTION_MONTHS } from '../src/constants.js';
import { pool } from '../src/models/db.js';
import { purgeOldEmailLogs } from '../src/models/email-log.js';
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
        process.exitCode = Math.max(exitCodeFor(result), exitCodeFor(trials), exitCodeFor(digests));
    }
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
