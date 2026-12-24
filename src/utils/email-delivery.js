import { EMAIL_ALARM_FAILED_SHARE, EMAIL_ALARM_MIN_FAILED } from '../constants.js';

/**
 * Sums recent email outcomes and says whether sending is failing (CLD-059). One refused address
 * is ordinary, so the alarm needs several failures that are also a large share of all attempts.
 * Emails still pending (an attempt that never finished) are counted apart, not as failures.
 * @param {Array<{kind: string, status: string, error: string|null, count: number}>} rows
 * @returns {{sent: number, failed: number, pending: number, alarm: boolean, failures: string[]}}
 *          failures: "kind: error ×count" lines for the job's log, most frequent first.
 */
const emailDeliveryReport = (rows) => {
    const total = (status) => rows.filter((row) => row.status === status).reduce((sum, row) => sum + row.count, 0);
    const sent = total('sent');
    const failed = total('failed');
    const pending = total('pending');
    const failures = rows
        .filter((row) => row.status === 'failed')
        .sort((a, b) => b.count - a.count)
        .map((row) => `${row.kind}: ${row.error ?? 'send_failed'} ×${row.count}`);
    const alarm = failed >= EMAIL_ALARM_MIN_FAILED && failed / (sent + failed) >= EMAIL_ALARM_FAILED_SHARE;
    return { sent, failed, pending, alarm, failures };
};

export { emailDeliveryReport };
