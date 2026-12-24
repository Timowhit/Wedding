import { MAX_SENT_QUESTIONNAIRES, MESSAGE_KINDS, QUESTION_TYPES, SPARE_QUESTION_ROWS } from '../constants.js';
import { PG_ERRORS } from '../models/db.js';
import {
    createMessage,
    createQuestionnaire,
    deleteMessage,
    deleteQuestionnaire,
    deleteSentQuestionnaire,
    findMessage,
    findMessages,
    findQuestionnaire,
    findQuestionnaires,
    findSentQuestionnaire,
    findSentQuestionnaires,
    saveAnswers,
    sendQuestionnaire,
    updateMessage,
    updateQuestionnaire
} from '../models/library.js';
import { createPackage, deletePackage, findPackage, findPackages, updatePackage } from '../models/packages.js';
import { createTaxRate, deleteTaxRate, findTaxRates } from '../models/tax-rates.js';
import { findMembers } from '../models/weddings.js';
import { setFlash } from '../utils/flash.js';
import { daysUntil, formatDate } from '../utils/format.js';
import { weddingToday } from '../utils/today.js';
import { isUuid, readText } from '../validators/common.js';
import {
    MAX_BUILDER_ROWS,
    fillPlaceholders,
    normaliseQuestions,
    validateAnswers,
    validateMessage,
    validateQuestionnaire
} from '../validators/library.js';
import { INVOICE_LIMITS, validatePackage, validateTaxRate } from '../validators/invoices.js';

const EMPTY_MESSAGE = Object.freeze({ kind: 'email', name: '', subject: '', body: '' });
const DUPLICATE_NAME = { field: 'name', key: 'library.nameTaken' };
const blankRow = () => ({ text: '', type: 'short', options: '' });
// Some email apps and browsers cut off mailto: links longer than about this many characters.
const MAILTO_SAFE_LENGTH = 2000;

// ---------- The library page ----------

const EMPTY_PACKAGE = Object.freeze({ name: '', description: '', price: '' });
const DUPLICATE_PACKAGE = { field: 'name', key: 'packages.nameTaken' };
const EMPTY_TAX_RATE = Object.freeze({ name: '', rate: '' });
const DUPLICATE_TAX_RATE = { field: 'name', key: 'taxRates.nameTaken' };

const renderLibrary = async (req, res, { status = 200, messageForm, packageForm, taxRateForm } = {}) => {
    const userId = req.session.user.id;
    const isPlanner = req.session.user.isPlanner;
    const [messages, questionnaires, packages, taxRates] = await Promise.all([
        findMessages(userId),
        findQuestionnaires(userId),
        isPlanner ? findPackages(userId) : [],
        isPlanner ? findTaxRates(userId) : []
    ]);
    res.status(status).render('library', {
        isPlanner,
        packages,
        packageLimits: INVOICE_LIMITS,
        packageForm: packageForm ?? { values: EMPTY_PACKAGE, errors: [] },
        taxRates,
        taxRateForm: taxRateForm ?? { values: EMPTY_TAX_RATE, errors: [] },
        title: req.t('library.title'),
        kinds: MESSAGE_KINDS,
        groups: MESSAGE_KINDS.map((kind) => ({ kind, messages: messages.filter((m) => m.kind === kind) })),
        questionnaires,
        messageForm: messageForm ?? { values: EMPTY_MESSAGE, errors: [] }
    });
};

/** GET /library: the person's message templates and questionnaires. */
const showLibrary = (req, res) => renderLibrary(req, res);

// ---------- Service packages (planners: the lines their invoices start from) ----------

/** POST /library/packages */
const processNewPackage = async (req, res) => {
    const { values, data, errors } = validatePackage(req.body);
    if (errors.length === 0) {
        try {
            const created = await createPackage(req.session.user.id, data);
            if (created) setFlash(req, 'success', 'packages.saved', { name: data.name });
            else setFlash(req, 'error', 'packages.limit');
            return res.redirect('/library');
        } catch (error) {
            if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
            errors.push(DUPLICATE_PACKAGE);
        }
    }
    renderLibrary(req, res, { status: 400, packageForm: { values, errors } });
};

const loadPackage = (req) => (isUuid(req.params.id) ? findPackage(req.params.id, req.session.user.id) : null);

const renderEditPackage = (req, res, { status = 200, id, values, errors = [] }) =>
    res
        .status(status)
        .render('edit-package', { title: req.t('packages.edit'), id, values, errors, limits: INVOICE_LIMITS });

/** GET /library/packages/:id/edit */
const showEditPackage = async (req, res, next) => {
    const pkg = await loadPackage(req);
    if (!pkg) return next();
    renderEditPackage(req, res, {
        id: pkg.id,
        values: { name: pkg.name, description: pkg.description ?? '', price: pkg.price }
    });
};

/** POST /library/packages/:id/edit */
const processEditPackage = async (req, res, next) => {
    const pkg = await loadPackage(req);
    if (!pkg) return next();
    const { values, data, errors } = validatePackage(req.body);
    if (errors.length === 0) {
        try {
            await updatePackage(pkg.id, req.session.user.id, data);
            setFlash(req, 'success', 'packages.saved', { name: data.name });
            return res.redirect('/library');
        } catch (error) {
            if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
            errors.push(DUPLICATE_PACKAGE);
        }
    }
    renderEditPackage(req, res, { status: 400, id: pkg.id, values, errors });
};

/** POST /library/packages/:id/delete: invoices keep their own copy of the line. */
const processDeletePackage = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deletePackage(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'library.deleted');
    res.redirect('/library');
};

// ---------- Tax rates (planners: what an invoice line can be taxed at, CLD-035) ----------

/** POST /library/tax-rates */
const processNewTaxRate = async (req, res) => {
    const { values, data, errors } = validateTaxRate(req.body);
    if (errors.length === 0) {
        try {
            const created = await createTaxRate(req.session.user.id, data);
            if (created) setFlash(req, 'success', 'taxRates.saved', { name: data.name });
            else setFlash(req, 'error', 'taxRates.limit');
            return res.redirect('/library');
        } catch (error) {
            if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
            errors.push(DUPLICATE_TAX_RATE);
        }
    }
    renderLibrary(req, res, { status: 400, taxRateForm: { values, errors } });
};

/** POST /library/tax-rates/:id/delete: invoice lines keep the name and rate they were charged. */
const processDeleteTaxRate = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteTaxRate(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'library.deleted');
    res.redirect('/library');
};

/** POST /library/messages */
const processNewMessage = async (req, res) => {
    const { values, data, errors } = validateMessage(req.body);
    if (errors.length === 0) {
        try {
            const created = await createMessage(req.session.user.id, data);
            if (created) setFlash(req, 'success', 'library.messageSaved', { name: data.name });
            else setFlash(req, 'error', 'library.messageLimit');
            return res.redirect('/library');
        } catch (error) {
            if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
            errors.push(DUPLICATE_NAME);
        }
    }
    renderLibrary(req, res, { status: 400, messageForm: { values, errors } });
};

const loadMessage = (req) => (isUuid(req.params.id) ? findMessage(req.params.id, req.session.user.id) : null);

const renderEditMessage = (req, res, { status = 200, id, values, errors = [] }) =>
    res
        .status(status)
        .render('edit-message', { title: req.t('library.editMessage'), id, kinds: MESSAGE_KINDS, values, errors });

/** GET /library/messages/:id/edit */
const showEditMessage = async (req, res, next) => {
    const message = await loadMessage(req);
    if (!message) return next();
    renderEditMessage(req, res, { id: message.id, values: { ...message, subject: message.subject ?? '' } });
};

/** POST /library/messages/:id/edit */
const processEditMessage = async (req, res, next) => {
    const message = await loadMessage(req);
    if (!message) return next();
    const { values, data, errors } = validateMessage(req.body);
    if (errors.length === 0) {
        try {
            await updateMessage(message.id, req.session.user.id, data);
            setFlash(req, 'success', 'library.messageSaved', { name: data.name });
            return res.redirect('/library');
        } catch (error) {
            if (error.code !== PG_ERRORS.UNIQUE_VIOLATION) throw error;
            errors.push(DUPLICATE_NAME);
        }
    }
    renderEditMessage(req, res, { status: 400, id: message.id, values, errors });
};

/** POST /library/messages/:id/delete */
const processDeleteMessage = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteMessage(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'library.deleted');
    res.redirect('/library');
};

/**
 * GET /library/messages/:id/use: the message filled in for the active wedding, to copy, open in
 * the person's email app or print. Nothing is sent from the server.
 */
const showUseMessage = async (req, res, next) => {
    const message = await loadMessage(req);
    if (!message) return next();
    const daysLeft = daysUntil(req.wedding.wedding_date, weddingToday(req.wedding));
    const fields = {
        couple: req.wedding.name,
        date: req.wedding.wedding_date ? formatDate(req.wedding.wedding_date, res.locals.lang) : '',
        days_left: daysLeft === null ? '' : String(Math.max(daysLeft, 0)),
        planner: req.session.user.businessName || req.session.user.name
    };
    const subject = fillPlaceholders(message.subject ?? '', fields);
    const body = fillPlaceholders(message.body, fields);
    const recipients = (await findMembers(req.wedding.id))
        // Messages are for the couple and the planning side, never the wedding's vendors.
        .filter((member) => member.user_id !== req.session.user.id && member.role !== 'vendor')
        // Encoded, so an unusual address can never add mailto fields of its own.
        .map((member) => encodeURIComponent(member.email).replace(/%40/g, '@'));
    const mailto = `mailto:${recipients.join(',')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    res.render('use-message', {
        title: message.name,
        message,
        subject,
        body,
        mailto,
        mailtoTooLong: mailto.length > MAILTO_SAFE_LENGTH
    });
};

// ---------- Questionnaire builder ----------

/** Builder rows: the saved questions plus a few empty ones to add more without JavaScript. */
const builderRows = (questions) => [
    ...questions.map((q) => ({ text: q.text, type: q.type, options: q.options.join('\n') })),
    ...Array.from({ length: SPARE_QUESTION_ROWS }, blankRow)
];

const renderBuilder = (req, res, { status = 200, id = null, values, errors = [], focus = null }) =>
    res.status(status).render('edit-questionnaire', {
        title: req.t(id ? 'library.editQuestionnaire' : 'library.newQuestionnaire'),
        id,
        types: QUESTION_TYPES,
        maxRows: MAX_BUILDER_ROWS,
        focus,
        values: { ...values, rows: values.rows.length > 0 ? values.rows : builderRows([]) },
        errors
    });

/** GET /library/questionnaires/new */
const showNewQuestionnaire = (req, res) =>
    renderBuilder(req, res, { values: { title: '', intro: '', rows: builderRows([]) } });

const ROW_ACTION = /^(add|remove):(\d{1,3})$/;

/**
 * A question's −/+ pill without JavaScript posts the form with row_action ("add:2" adds an empty
 * question under the third, "remove:2" removes it): show the form again, saving nothing and
 * showing no errors yet. The last question stays, and no more than the builder's rows are added.
 */
const changeRows = (req, res, id = null) => {
    const { values } = validateQuestionnaire(req.body);
    const rows = [...values.rows];
    const [, action, at] = ROW_ACTION.exec(readText(req.body.row_action)) ?? [];
    const index = Number(at);
    let focus = null;
    if (action === 'add' && index < rows.length && rows.length < MAX_BUILDER_ROWS) {
        rows.splice(index + 1, 0, blankRow());
        focus = index + 1;
    } else if (action === 'remove' && index < rows.length && rows.length > 1) {
        rows.splice(index, 1);
    }
    renderBuilder(req, res, { id, values: { ...values, rows }, focus });
};

/** POST /library/questionnaires */
const processNewQuestionnaire = async (req, res) => {
    if (req.body?.row_action) return changeRows(req, res);
    const { values, data, errors } = validateQuestionnaire(req.body);
    if (errors.length > 0) return renderBuilder(req, res, { status: 400, values, errors });
    const created = await createQuestionnaire(req.session.user.id, data);
    if (created) setFlash(req, 'success', 'library.questionnaireSaved', { title: data.title });
    else setFlash(req, 'error', 'library.questionnaireLimit');
    res.redirect('/library');
};

const loadQuestionnaire = (req) =>
    isUuid(req.params.id) ? findQuestionnaire(req.params.id, req.session.user.id) : null;

/** GET /library/questionnaires/:id/edit */
const showEditQuestionnaire = async (req, res, next) => {
    const questionnaire = await loadQuestionnaire(req);
    if (!questionnaire) return next();
    renderBuilder(req, res, {
        id: questionnaire.id,
        values: {
            title: questionnaire.title,
            intro: questionnaire.intro ?? '',
            rows: builderRows(normaliseQuestions(questionnaire.questions))
        }
    });
};

/** POST /library/questionnaires/:id/edit */
const processEditQuestionnaire = async (req, res, next) => {
    const questionnaire = await loadQuestionnaire(req);
    if (!questionnaire) return next();
    if (req.body?.row_action) return changeRows(req, res, questionnaire.id);
    const { values, data, errors } = validateQuestionnaire(req.body);
    if (errors.length > 0) return renderBuilder(req, res, { status: 400, id: questionnaire.id, values, errors });
    await updateQuestionnaire(questionnaire.id, req.session.user.id, data);
    setFlash(req, 'success', 'library.questionnaireSaved', { title: data.title });
    res.redirect('/library');
};

/** POST /library/questionnaires/:id/delete (questionnaires already sent to weddings stay there). */
const processDeleteQuestionnaire = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteQuestionnaire(req.params.id, req.session.user.id))) return next();
    setFlash(req, 'success', 'library.deleted');
    res.redirect('/library');
};

// ---------- Questionnaires in a wedding ----------

/** GET /questionnaires: what was sent to this wedding, and (for editors) what they could send. */
const showQuestionnaires = async (req, res) => {
    const [sent, mine] = await Promise.all([
        findSentQuestionnaires(req.wedding.id),
        res.locals.canAskDecisions ? findQuestionnaires(req.session.user.id) : []
    ]);
    res.render('questionnaires', { title: req.t('questionnaires.title'), sent, mine });
};

/** POST /questionnaires/send: copies one of the sender's questionnaires into the wedding. */
const processSendQuestionnaire = async (req, res, next) => {
    const questionnaire = isUuid(req.body?.questionnaire_id)
        ? await findQuestionnaire(req.body.questionnaire_id, req.session.user.id)
        : null;
    if (!questionnaire) return next();
    const questions = normaliseQuestions(questionnaire.questions);
    const sent = await sendQuestionnaire(
        req.wedding.id,
        { title: questionnaire.title, intro: questionnaire.intro, questions },
        req.session.user.id
    );
    if (sent) setFlash(req, 'success', 'questionnaires.sent', { title: questionnaire.title });
    else setFlash(req, 'error', 'questionnaires.limit', { max: MAX_SENT_QUESTIONNAIRES });
    res.redirect('/questionnaires');
};

const loadSent = async (req) => {
    const sent = isUuid(req.params.id) ? await findSentQuestionnaire(req.params.id, req.wedding.id) : null;
    return sent ? { ...sent, questions: normaliseQuestions(sent.questions) } : null;
};

const renderSent = (req, res, sent, { status = 200, values = null, errors = [], conflict = false } = {}) =>
    res.status(status).render('questionnaire', {
        title: sent.title,
        sent,
        conflict,
        values: values ?? sent.questions.map((_, i) => (Array.isArray(sent.answers) ? (sent.answers[i] ?? '') : '')),
        errors
    });

/** GET /questionnaires/:id: answer it (the couple) or read the answers (everyone else). */
const showSentQuestionnaire = async (req, res, next) => {
    const sent = await loadSent(req);
    if (!sent) return next();
    renderSent(req, res, sent);
};

/** POST /questionnaires/:id/answers (whoever answers decisions in this wedding). */
const processAnswers = async (req, res, next) => {
    const sent = await loadSent(req);
    if (!sent) return next();
    const { values, data, errors } = validateAnswers(req.body, sent.questions);
    if (errors.length > 0) return renderSent(req, res, sent, { status: 400, values, errors });
    // A form from before this change has no version: it saves as before (the last save wins).
    const seen = typeof req.body.seen === 'string' ? req.body.seen : null;
    if (!(await saveAnswers(sent.id, req.wedding.id, data.answers, req.session.user.id, seen))) {
        const latest = await loadSent(req);
        if (!latest) return next();
        // Someone saved in the meantime: keep this person's answers on the page, save nothing.
        return renderSent(req, res, latest, { status: 409, values, conflict: true });
    }
    setFlash(req, 'success', 'questionnaires.answered', { title: sent.title });
    res.redirect(`/questionnaires/${sent.id}`);
};

/** POST /questionnaires/:id/delete */
const processDeleteSent = async (req, res, next) => {
    if (!isUuid(req.params.id) || !(await deleteSentQuestionnaire(req.params.id, req.wedding.id))) return next();
    setFlash(req, 'success', 'library.deleted');
    res.redirect('/questionnaires');
};

export {
    showLibrary,
    processNewMessage,
    showEditMessage,
    processEditMessage,
    processDeleteMessage,
    processNewPackage,
    showEditPackage,
    processEditPackage,
    processDeletePackage,
    processNewTaxRate,
    processDeleteTaxRate,
    showUseMessage,
    showNewQuestionnaire,
    processNewQuestionnaire,
    showEditQuestionnaire,
    processEditQuestionnaire,
    processDeleteQuestionnaire,
    showQuestionnaires,
    processSendQuestionnaire,
    showSentQuestionnaire,
    processAnswers,
    processDeleteSent
};
