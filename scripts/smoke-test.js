/**
 * Post-deploy smoke test (CLD-078): GET a few public pages of the live site and fail if any is not
 * a 200 with a Content-Security-Policy header. Read-only: no sign-in, no cookies, no writes.
 * Usage: SMOKE_URL=https://your-site npm run smoke   (the scheduled GitHub workflow sets it from
 * the repository variable SMOKE_URL, and skips when that is not set)
 */
import { runSmoke, SMOKE_PATHS } from '../src/utils/smoke.js';

const target = process.env.SMOKE_URL?.trim();
if (!target) {
    console.info('SMOKE_URL is not set: nothing to check.');
} else {
    const problems = await runSmoke(target);
    if (problems.length === 0) {
        console.info(`Smoke test passed: ${SMOKE_PATHS.join(', ')}.`);
    } else {
        for (const problem of problems) console.error(`Smoke test failed: ${problem}`);
        process.exitCode = 1;
    }
}
