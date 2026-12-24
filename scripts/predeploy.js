/**
 * Pre-deploy check (CLD-078): required settings, database, then pending migrations, and a report
 * of which optional integrations are off. Stops the release (exit code 1) only for the first three.
 * Usage: npm run predeploy   (Render: set it as the web service's Pre-Deploy Command)
 */
import { migrate } from '../src/db/migrate.js';
import { runPredeploy } from '../src/db/predeploy.js';
import { pool } from '../src/models/db.js';
import { isEmailConfigured } from '../src/services/email.js';
import { isGoogleConfigured } from '../src/services/google.js';
import { feedbackAddress } from '../src/services/notifications.js';
import { isSpotifyConfigured } from '../src/services/spotify.js';
import { isStripeConfigured } from '../src/services/stripe.js';
import { isUnsplashConfigured } from '../src/services/unsplash.js';
import { legalDraftWarning } from '../src/utils/legal.js';

const integrations = [
    { name: 'Email (SMTP)', on: isEmailConfigured() },
    { name: 'Billing (Stripe)', on: isStripeConfigured() },
    { name: 'Legal details (LEGAL_*)', on: legalDraftWarning() === null },
    { name: 'Google sign-in and calendar', on: isGoogleConfigured() },
    { name: 'Spotify search', on: isSpotifyConfigured() },
    { name: 'Unsplash photos', on: isUnsplashConfigured() },
    { name: 'Founding feedback (FEEDBACK_EMAIL)', on: feedbackAddress() !== null }
];

try {
    const result = await runPredeploy({ env: process.env, pool, migrate, integrations });
    if (!result.ok) process.exitCode = 1;
} finally {
    await pool.end();
}
