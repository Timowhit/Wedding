/**
 * The couple's progress strip on a planner wedding's home (CLD-074, owner decision D5 of
 * 2026-12-08): four milestones, each not started, in progress or done, from figures the home page
 * already loads. Pure, so the rules are tested without a database.
 */

const MILESTONE_STATES = Object.freeze(['todo', 'progress', 'done']);
const MILESTONE_KEYS = Object.freeze(['vendors', 'decisions', 'payments', 'details']);

/**
 * @param {boolean} started
 * @param {boolean} done
 * @returns {'todo'|'progress'|'done'}
 */
const stateOf = (started, done) => (done ? 'done' : started ? 'progress' : 'todo');

/**
 * Builds the milestones in the order a wedding usually reaches them.
 * - Vendors booked: done when at least one vendor is booked and every vendor still being
 *   considered is booked (declined ones do not count).
 * - Decisions done: done when every decision asked is approved.
 * - Payments: done when something is committed and nothing is still owed (money figures come from
 *   `findMoneySummary`, never recomputed here).
 * - Final details: done when every guest has answered and the event-day schedule has items.
 * @param {{
 *   vendors: {total: number, booked: number, declined: number},
 *   decisions: {total: number, approved: number},
 *   money: {committed: number, owed: number},
 *   guests: {total: number, pending: number},
 *   scheduleItems: number
 * }} figures
 * @param {{formatMoney?: (amount: number) => string}} [options] - Formats the amount still owed.
 * @returns {Array<{key: string, state: 'todo'|'progress'|'done', href: string, detail: {key: string, vars?: object}}>}
 */
const weddingMilestones = ({ vendors, decisions, money, guests, scheduleItems }, { formatMoney = String } = {}) => {
    const considered = vendors.total - vendors.declined;
    const vendorsDone = vendors.booked > 0 && vendors.booked >= considered;
    const decisionsDone = decisions.total > 0 && decisions.approved === decisions.total;
    const paymentsDone = money.committed > 0 && money.owed <= 0;
    const guestsAnswered = guests.total > 0 && guests.pending === 0;
    const detailsDone = guestsAnswered && scheduleItems > 0;

    let detailsDetail;
    if (guests.pending > 0) {
        detailsDetail = {
            key: guests.pending === 1 ? 'milestones.guestsWaitingOne' : 'milestones.guestsWaiting',
            vars: { count: guests.pending }
        };
    } else if (scheduleItems === 0) detailsDetail = { key: 'milestones.noSchedule' };
    else if (guests.total === 0) detailsDetail = { key: 'milestones.noGuests' };
    else detailsDetail = { key: 'milestones.detailsReady' };

    return [
        {
            key: 'vendors',
            href: '/vendors',
            state: stateOf(vendors.booked > 0, vendorsDone),
            detail:
                considered <= 0
                    ? { key: 'milestones.noVendors' }
                    : { key: 'milestones.vendorsDetail', vars: { booked: vendors.booked, total: considered } }
        },
        {
            key: 'decisions',
            href: '/decisions',
            state: stateOf(decisions.approved > 0, decisionsDone),
            detail:
                decisions.total === 0
                    ? { key: 'milestones.noDecisions' }
                    : {
                          key: 'milestones.decisionsDetail',
                          vars: { approved: decisions.approved, total: decisions.total }
                      }
        },
        {
            key: 'payments',
            href: '/budget',
            state: stateOf(money.committed > 0 && money.owed < money.committed, paymentsDone),
            detail:
                money.committed <= 0
                    ? { key: 'milestones.nothingCommitted' }
                    : money.owed > 0
                      ? { key: 'milestones.stillOwed', vars: { amount: formatMoney(money.owed) } }
                      : { key: 'milestones.allPaid' }
        },
        {
            key: 'details',
            href: guests.pending > 0 || (guests.total === 0 && scheduleItems > 0) ? '/guests' : '/schedule',
            state: stateOf(guests.total - guests.pending > 0 || scheduleItems > 0, detailsDone),
            detail: detailsDetail
        }
    ];
};

export { MILESTONE_KEYS, MILESTONE_STATES, weddingMilestones };
