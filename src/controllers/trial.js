import { TRIAL_WEDDING_DAYS_AHEAD } from '../constants.js';
import { createPlannerTrial, createTrial, deleteExpiredTrials } from '../models/trials.js';
import { setFlash } from '../utils/flash.js';
import { startUserSession } from '../utils/session.js';
import { todayIso } from '../utils/today.js';
import { SOON_WEDDING_NAME, plannerExamples, weddingExamples } from '../utils/trial-examples.js';
import { readSignupKind } from '../validators/auth.js';
import { dueDateFrom } from '../validators/templates.js';

/** GET /try: what a trial is, with a button for a planner's trial and one for a couple's. */
const showTry = (req, res) =>
    res.render('try', { title: req.t('trial.title'), description: req.t('meta.try'), noindex: true });

/**
 * POST /try: a private trial with examples, kept if the visitor signs up: one wedding, or a
 * planner's account with client weddings (`as=planner`). Trials left alone for a day are cleared
 * first, so they never pile up even without a scheduled job.
 */
const processTry = async (req, res) => {
    await deleteExpiredTrials();
    const today = todayIso();
    const visitor = { displayName: req.t('trial.guestName'), language: req.lang };
    if (readSignupKind(req.body?.as) === 'planner') {
        await startUserSession(req, await createPlannerTrial(visitor, plannerExamples(req.t, today)));
        setFlash(req, 'info', 'trial.startedPlanner', { name: SOON_WEDDING_NAME });
        return res.redirect('/planner');
    }
    const weddingDate = dueDateFrom(today, -TRIAL_WEDDING_DAYS_AHEAD);
    const user = await createTrial(
        { ...visitor, weddingName: req.t('trial.weddingName'), weddingDate },
        weddingExamples(req.t, weddingDate, today)
    );
    await startUserSession(req, user);
    setFlash(req, 'info', 'trial.started');
    res.redirect('/');
};

export { showTry, processTry };
