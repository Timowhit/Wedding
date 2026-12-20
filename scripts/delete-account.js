/**
 * Deletes one person's account on their request, by the same rules as Settings > Delete your
 * account (models/accounts.js): the weddings only they belong to go too, a wedding holding invoices
 * is kept, and it refuses while their plan still charges, while they are the only owner of a
 * wedding others belong to, or while they run a company with other planners in it.
 * Usage: npm run delete-account -- person@example.com --yes   (reads DB_URL from .env)
 * Check DB_URL points at the right database first: this cannot be undone.
 */
import { deleteAccount } from '../src/models/accounts.js';
import { findUserForLogin } from '../src/models/users.js';
import { pool } from '../src/models/db.js';

const args = process.argv.slice(2);
const email = args
    .find((arg) => !arg.startsWith('--'))
    ?.trim()
    .toLowerCase();

try {
    if (!email || !args.includes('--yes')) {
        console.error('Usage: npm run delete-account -- person@example.com --yes');
        process.exitCode = 2;
    } else {
        const user = await findUserForLogin(email);
        if (!user) {
            console.error('No account has that email.');
            process.exitCode = 1;
        } else {
            const result = await deleteAccount(user.id);
            const messages = {
                deleted: `Account deleted, with ${result.weddingsDeleted} wedding(s); ${result.weddingsKept} kept for their invoices.`,
                missing: 'The account was already gone.',
                subscription: 'Refused: their plan still charges. Cancel it in Stripe (or ask them to) first.',
                soleOwner: `Refused: they are the only owner of ${result.weddings?.length} shared wedding(s). Hand them over first.`,
                companyAdmin: 'Refused: they run a company with other planners in it.'
            };
            // Names of weddings and companies are customer data: never in the log.
            console.info(messages[result.outcome]);
            if (result.outcome !== 'deleted' && result.outcome !== 'missing') process.exitCode = 1;
        }
    }
} catch (err) {
    console.error(err.message);
    process.exitCode = 1;
} finally {
    await pool.end();
}
