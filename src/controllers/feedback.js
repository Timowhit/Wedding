import { FEEDBACK_MESSAGE_MAX } from '../constants.js';
import { feedbackAddress, sendFeedback } from '../services/notifications.js';
import { isEmailConfigured } from '../services/email.js';
import { setFlash } from '../utils/flash.js';
import { validateFeedback } from '../validators/feedback.js';

/** Only founding planners have the feedback channel (Founding Planner Program, CLD-105). */
const isFounding = (req) => Boolean(req.session.user.isPlanner && req.session.user.foundingNumber);

const renderFeedback = (req, res, { status = 200, values = { message: '' }, errors = [] } = {}) =>
    res.status(status).render('feedback', {
        title: req.t('feedback.title'),
        open: Boolean(feedbackAddress()) && isEmailConfigured(),
        values,
        errors,
        messageMax: FEEDBACK_MESSAGE_MAX
    });

/** GET /feedback: the founding planners' feedback form. Anyone else gets a 404. */
const showFeedback = (req, res, next) => (isFounding(req) ? renderFeedback(req, res) : next());

/**
 * POST /feedback: emails the message to the owner (FEEDBACK_EMAIL), replies going to the planner.
 * A failed send keeps what was typed so nothing is lost.
 */
const processFeedback = async (req, res, next) => {
    if (!isFounding(req)) return next();
    const { values, data, errors } = validateFeedback(req.body);
    if (errors.length > 0) return renderFeedback(req, res, { status: 400, values, errors });
    const user = req.session.user;
    const status = await sendFeedback(
        { id: user.id, name: user.name, email: user.email, foundingNumber: user.foundingNumber },
        data.message
    );
    if (status !== 'sent' && status !== 'duplicate') {
        return renderFeedback(req, res, {
            status: status === 'off' ? 409 : 502,
            values,
            errors: [{ field: 'message', key: status === 'off' ? 'feedback.closed' : 'feedback.failed' }]
        });
    }
    setFlash(req, 'success', 'feedback.sent');
    res.redirect('/feedback');
};

export { showFeedback, processFeedback };
