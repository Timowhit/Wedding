import {
    INVOICE_DISCOUNT_KINDS,
    INVOICE_DUE_DAYS,
    INVOICE_PAYMENT_KINDS,
    INVOICE_PAYMENT_METHODS
} from '../constants.js';
import {
    addInstallment,
    addInvoiceLine,
    addInvoicePayment,
    createInvoice,
    deleteInstallment,
    deleteInvoice,
    deleteInvoiceLine,
    deleteInvoicePayment,
    findInvoice,
    findInvoiceIssuer,
    findInvoices,
    setInvoiceDiscount,
    updateInvoice,
    voidInvoice
} from '../models/invoices.js';
import { findEmailsAbout } from '../models/email-log.js';
import { findPackage, findPackages } from '../models/packages.js';
import { findTaxRate, findTaxRates } from '../models/tax-rates.js';
import { payeeAccount } from './online-payments.js';
import { isEmailConfigured } from '../services/email.js';
import { sendInvoice } from '../services/notifications.js';
import { setFlash } from '../utils/flash.js';
import { amountDueNow, invoiceNumberLabel, lineAmount, refundable, summarizeInvoice } from '../utils/invoices.js';
import { dayIso, weddingTimeZone, weddingToday } from '../utils/today.js';
import { isUuid } from '../validators/common.js';
import {
    INVOICE_LIMITS,
    validateInstallment,
    validateInvoice,
    validateDiscount,
    validateInvoiceLine,
    validateInvoicePayment,
    validateVoid
} from '../validators/invoices.js';

/** The invoice with its on-screen number and totals, as every invoice view shows it. */
const present = (invoice, today) => ({
    ...invoice,
    label: invoiceNumberLabel(invoice.number),
    summary: summarizeInvoice(invoice, today),
    lines: invoice.lines.map((line) => ({ ...line, amount: lineAmount(line) })),
    payments: invoice.payments.map((payment) => ({
        ...payment,
        receipt: invoiceNumberLabel(invoice.number, payment.receipt_no)
    }))
});

/** The invoice named in the URL, in the active wedding, or null (then the route answers 404). */
const loadInvoice = (req) => (isUuid(req.params.id) ? findInvoice(req.params.id, req.wedding.id) : null);

const blankForm = (values) => ({ values, errors: [] });

const emptyForms = (invoice, today) => ({
    edit: blankForm({
        title: invoice.title,
        issued_on: invoice.issued_on,
        due_on: invoice.due_on,
        notes: invoice.notes ?? ''
    }),
    line: blankForm({ description: '', quantity: '1', unit_price: '', tax_rate_id: '' }),
    discount: blankForm({
        discount_kind: invoice.discount_kind ?? 'amount',
        discount_value:
            invoice.discount_value === null || invoice.discount_value === undefined
                ? ''
                : String(Number(invoice.discount_value))
    }),
    installment: blankForm({ label: '', amount: '', due_on: '' }),
    payment: blankForm({ kind: 'payment', amount: '', received_on: today, method: 'bank', note: '' }),
    void: blankForm({ reason: '' })
});

/**
 * Invoices go out in the name and number sequence of the wedding's planner (its owner), even when
 * an assistant writes them; the person signed in issues them only if the owner is not a planner.
 */
const issuerOf = async (req) => (await findInvoiceIssuer(req.wedding.id)) ?? req.session.user.id;

// ---------- The list ----------

const renderInvoices = async (req, res, { status = 200, form } = {}) => {
    const today = weddingToday(req.wedding);
    const manage = res.locals.canManageInvoices;
    const issuerId = manage ? await issuerOf(req) : null;
    const [invoices, packages] = await Promise.all([
        findInvoices(req.wedding.id),
        issuerId ? findPackages(issuerId) : []
    ]);
    res.status(status).render('invoices', {
        title: req.t('invoices.title'),
        invoices: invoices.map((invoice) => present(invoice, today)),
        packages,
        limits: INVOICE_LIMITS,
        dueDays: INVOICE_DUE_DAYS,
        form: form ?? blankForm({ title: '', issued_on: today, due_on: '', notes: '', package_id: '' })
    });
};

/** GET /invoices: the wedding's invoices (planner weddings only). */
const showInvoices = (req, res) => renderInvoices(req, res);

/** POST /invoices: a new invoice, started from one of the planner's packages or empty. */
const processNewInvoice = async (req, res) => {
    const { values, data, errors } = validateInvoice(req.body);
    const issuerId = await issuerOf(req);
    // The package is looked up by id among the issuing planner's own, never taken from the form.
    const pkg = data.packageId && errors.length === 0 ? await findPackage(data.packageId, issuerId) : null;
    if (data.packageId && !pkg && errors.length === 0) errors.push({ field: 'package_id', key: 'validation.choice' });
    if (errors.length > 0) return renderInvoices(req, res, { status: 400, form: { values, errors } });
    const created = await createInvoice(req.wedding.id, issuerId, {
        title: data.title,
        issuedOn: data.issuedOn,
        dueOn: data.dueOn,
        notes: data.notes,
        line: pkg ? { description: pkg.name, quantity: 1, unitPrice: Number(pkg.price) } : null
    });
    setFlash(req, 'success', 'invoices.created', { number: invoiceNumberLabel(created.number) });
    res.redirect(`/invoices/${created.id}`);
};

// ---------- One invoice ----------

const renderInvoice = async (req, res, invoice, { status = 200, view = 'invoice', forms = {} } = {}) => {
    const today = weddingToday(req.wedding);
    const shown = present(invoice, today);
    // Who it was emailed to is the planner side's business, and only shown on the invoice page.
    const manageHere = view === 'invoice' && res.locals.canManageInvoices;
    const [emails, taxRates] = await Promise.all([
        manageHere ? findEmailsAbout(invoice.id, req.wedding.id) : [],
        // The line form offers the issuing planner's own rates, as invoices start from their packages.
        manageHere && !invoice.voided ? issuerOf(req).then(findTaxRates) : []
    ]);
    // What the couple can pay online now (CLD-033), offered only when the planner's Stripe account can take it.
    const dueNow = view === 'invoice' && res.locals.canPayInvoices ? amountDueNow(shown.summary, shown.voided) : 0;
    const payOnline = dueNow > 0 && (await payeeAccount(invoice)) ? { amount: dueNow } : null;
    res.status(status).render(view, {
        title: `${shown.label} · ${invoice.title}`,
        invoice: shown,
        emails: emails.map((email) => ({ ...email, day: dayIso(email.created_at, weddingTimeZone(req.wedding)) })),
        emailEnabled: isEmailConfigured(),
        methods: INVOICE_PAYMENT_METHODS,
        kinds: INVOICE_PAYMENT_KINDS,
        payOnline,
        discountKinds: INVOICE_DISCOUNT_KINDS,
        taxRates,
        limits: INVOICE_LIMITS,
        dueDays: INVOICE_DUE_DAYS,
        forms: { ...emptyForms(invoice, today), ...forms },
        ...(view === 'invoice-print' ? { bodyClass: 'print-view print-mono', forceLightMode: true } : {})
    });
};

/** GET /invoices/:id */
const showInvoice = async (req, res, next) => {
    const invoice = await loadInvoice(req);
    if (!invoice) return next();
    return renderInvoice(req, res, invoice);
};

/** GET /invoices/:id/print: the invoice on a plain page, to print or save as PDF. */
const showInvoicePrint = async (req, res, next) => {
    const invoice = await loadInvoice(req);
    if (!invoice) return next();
    return renderInvoice(req, res, invoice, { view: 'invoice-print' });
};

/** GET /invoices/:id/payments/:pid/receipt: a receipt (or refund note) for one recorded payment. */
const showReceipt = async (req, res, next) => {
    const invoice = await loadInvoice(req);
    const payment = invoice?.payments.find((p) => p.id === req.params.pid);
    if (!payment) return next();
    // The balance as it stood after this payment (later payments and refunds left out), so an
    // old receipt reprinted today still says what it said then.
    const upToThis = invoice.payments.filter((p) => p.receipt_no <= payment.receipt_no);
    const shown = present({ ...invoice, payments: upToThis }, weddingToday(req.wedding));
    const receipt = invoiceNumberLabel(invoice.number, payment.receipt_no);
    res.render('invoice-receipt', {
        title: receipt,
        invoice: shown,
        payment: { ...payment, receipt },
        bodyClass: 'print-view print-mono',
        forceLightMode: true
    });
};

/** The form error for a save that was refused, with what the person needs to fix it. */
const refusal = (reason, invoice, res) =>
    reason === 'taxRate'
        ? { field: 'tax_rate_id', key: 'validation.choice' }
        : {
              field: 'amount',
              key: 'invoices.refundTooLarge',
              vars: { amount: res.locals.formatCurrency(refundable(invoice.payments), invoice.currency) }
          };

/**
 * Builds a POST handler that validates one of the invoice page's forms and saves it, or shows the
 * page again with what was typed. `save` returns false when the invoice is void or full.
 */
const invoiceForm =
    ({ form, validate, save, success }) =>
    async (req, res, next) => {
        const invoice = await loadInvoice(req);
        if (!invoice) return next();
        const { values, data, errors } = validate(req.body);
        if (errors.length > 0) {
            return renderInvoice(req, res, invoice, { status: 400, forms: { [form]: { values, errors } } });
        }
        const saved = await save(invoice, data, req);
        if (saved?.refused) {
            const error = refusal(saved.refused, invoice, res);
            return renderInvoice(req, res, invoice, { status: 400, forms: { [form]: { values, errors: [error] } } });
        }
        if (saved) {
            const [key, vars] = success(invoice, data, saved);
            setFlash(req, 'success', key, vars);
        } else setFlash(req, 'error', invoice.voided ? 'invoices.isVoid' : 'invoices.full');
        res.redirect(`/invoices/${invoice.id}`);
    };

const numberOf = (invoice) => ({ number: invoiceNumberLabel(invoice.number) });

/** POST /invoices/:id/edit: title, date and notes of an open invoice. */
const processEditInvoice = invoiceForm({
    form: 'edit',
    validate: validateInvoice,
    save: (invoice, data) => updateInvoice(invoice.id, invoice.wedding_id, data),
    success: (invoice) => ['invoices.saved', numberOf(invoice)]
});

/** POST /invoices/:id/lines */
const processNewLine = invoiceForm({
    form: 'line',
    validate: validateInvoiceLine,
    save: async (invoice, data, req) => {
        if (!data.taxRateId) return addInvoiceLine(invoice.id, invoice.wedding_id, data);
        // The rate is looked up among the issuing planner's own, never taken from the form, and
        // its name and rate are copied onto the line.
        const rate = await findTaxRate(data.taxRateId, await issuerOf(req));
        if (!rate) return { refused: 'taxRate' };
        return addInvoiceLine(invoice.id, invoice.wedding_id, { ...data, taxName: rate.name, taxRate: rate.rate });
    },
    success: (invoice) => ['invoices.lineAdded', numberOf(invoice)]
});

/** POST /invoices/:id/discount: sets the invoice's one discount, or takes it off when left empty. */
const processDiscount = invoiceForm({
    form: 'discount',
    validate: validateDiscount,
    save: (invoice, data) => setInvoiceDiscount(invoice.id, invoice.wedding_id, data),
    success: (invoice, data) => [data.kind ? 'invoices.discountSaved' : 'invoices.discountRemoved', numberOf(invoice)]
});

/** POST /invoices/:id/installments */
const processNewInstallment = invoiceForm({
    form: 'installment',
    validate: validateInstallment,
    save: (invoice, data) => addInstallment(invoice.id, invoice.wedding_id, data),
    success: (invoice) => ['invoices.installmentAdded', numberOf(invoice)]
});

/** POST /invoices/:id/payments: a payment the planner received, or a refund they gave. */
const processNewPayment = invoiceForm({
    form: 'payment',
    validate: validateInvoicePayment,
    save: (invoice, data) => addInvoicePayment(invoice.id, invoice.wedding_id, data),
    success: (invoice, data, saved) => [
        data.kind === 'refund' ? 'invoices.refundRecorded' : 'invoices.paymentRecorded',
        { number: invoiceNumberLabel(invoice.number, saved.receiptNo) }
    ]
});

/** POST /invoices/:id/void: the invoice owes nothing more but stays on record. */
const processVoid = invoiceForm({
    form: 'void',
    validate: validateVoid,
    save: (invoice, data) => voidInvoice(invoice.id, invoice.wedding_id, data.reason),
    success: (invoice) => ['invoices.voided', numberOf(invoice)]
});

/**
 * POST /invoices/:id/send: emails the invoice to the wedding's clients (CLD-034). Refused for a
 * void or empty invoice, and when no client has joined the wedding yet.
 */
const processSendInvoice = async (req, res, next) => {
    const invoice = await loadInvoice(req);
    if (!invoice) return next();
    const back = `/invoices/${invoice.id}`;
    const refuse = (key) => {
        setFlash(req, 'error', key, numberOf(invoice));
        res.redirect(back);
    };
    if (invoice.voided) return refuse('invoices.isVoid');
    if (invoice.lines.length === 0) return refuse('invoices.sendEmpty');
    if (!isEmailConfigured()) return refuse('invoices.emailOff');
    const { recipients, sent } = await sendInvoice(
        { id: req.wedding.id, name: req.wedding.name, time_zone: req.wedding.time_zone },
        invoice
    );
    if (recipients === 0) return refuse('invoices.noClients');
    if (sent === 0) return refuse('invoices.sendFailed');
    setFlash(req, 'success', sent === 1 ? 'invoices.emailedOne' : 'invoices.emailed', {
        ...numberOf(invoice),
        count: sent
    });
    res.redirect(back);
};

/** Builds a POST handler that removes one line, installment or payment (a mistake). */
const deleteItemHandler = (remove, param, key) => async (req, res, next) => {
    const invoice = await loadInvoice(req);
    const itemId = req.params[param];
    if (!invoice || !isUuid(itemId)) return next();
    const result = await remove(itemId, invoice.id, req.wedding.id);
    if (result === 'missing') return next();
    if (result === 'deleted') setFlash(req, 'success', key, numberOf(invoice));
    else setFlash(req, 'error', 'invoices.isVoid');
    res.redirect(`/invoices/${invoice.id}`);
};

/** POST /invoices/:id/lines/:lineId/delete */
const processDeleteLine = deleteItemHandler(deleteInvoiceLine, 'lineId', 'invoices.lineDeleted');
/** POST /invoices/:id/installments/:iid/delete */
const processDeleteInstallment = deleteItemHandler(deleteInstallment, 'iid', 'invoices.installmentDeleted');
/** POST /invoices/:id/payments/:pid/delete */
const processDeletePayment = deleteItemHandler(deleteInvoicePayment, 'pid', 'invoices.paymentDeleted');

/** POST /invoices/:id/delete: only an invoice with no recorded payments; others are voided. */
const processDeleteInvoice = async (req, res, next) => {
    if (!isUuid(req.params.id)) return next();
    const result = await deleteInvoice(req.params.id, req.wedding.id);
    if (result.status === 'missing') return next();
    if (result.status === 'has-payments') {
        setFlash(req, 'error', 'invoices.hasPayments');
        return res.redirect(`/invoices/${req.params.id}`);
    }
    setFlash(req, 'success', 'invoices.deleted', numberOf(result));
    res.redirect('/invoices');
};

export {
    showInvoices,
    processNewInvoice,
    showInvoice,
    showInvoicePrint,
    showReceipt,
    processEditInvoice,
    processNewLine,
    processDiscount,
    processNewInstallment,
    processNewPayment,
    processVoid,
    processSendInvoice,
    processDeleteLine,
    processDeleteInstallment,
    processDeletePayment,
    processDeleteInvoice
};
