import {
    INVOICE_DISCOUNT_KINDS,
    INVOICE_PAYMENT_KINDS,
    INVOICE_PAYMENT_METHODS,
    MAX_DISCOUNT_PERCENT,
    MAX_TAX_PERCENT
} from '../constants.js';
import { checkText, collectErrors, isUuid, isValidDate, parseMoney, readChoice, readText } from './common.js';

/** Longest values kept (characters). */
const INVOICE_LIMITS = Object.freeze({
    packageName: 120,
    packageDescription: 1000,
    title: 120,
    notes: 1000,
    lineDescription: 200,
    installmentLabel: 80,
    paymentNote: 300,
    voidReason: 300,
    taxName: 60
});
// Quantities such as 1, 2.5 or 12 (hours, items); NUMERIC(8,2) in the database.
const QUANTITY_PATTERN = /^\d{1,6}(\.\d{1,2})?$/;
// Percentages such as 10 or 12.5; NUMERIC(12,2) in the database.
const PERCENT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/;
// Tax rates such as 6.25 or 8.875; NUMERIC(6,3) in the database.
const TAX_RATE_PATTERN = /^\d{1,3}(\.\d{1,3})?$/;

/** Empty text is stored as NULL so "not filled in" has one representation. */
const orNull = (text) => (text === '' ? null : text);

/** Reads a required amount greater than 0 into `data`, or records the error. */
const positiveAmount = (fail, field, text) => {
    const amount = parseMoney(text);
    if (amount === null || amount === 0) {
        fail(field, 'validation.positiveAmount');
        return null;
    }
    return amount;
};

const requiredDate = (fail, field, text) => {
    if (!isValidDate(text)) fail(field, text === '' ? 'validation.required' : 'validation.date');
};

/**
 * Validates a service package in a planner's library.
 * @param {object} [body] - req.body
 * @returns {{values: {name: string, description: string, price: string}, data: {name: string, description: string|null, price: number|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validatePackage = (body = {}) => {
    const values = {
        name: readText(body.name),
        description: readText(body.description),
        price: readText(body.price)
    };
    const { errors, fail } = collectErrors();
    checkText(fail, 'name', values.name, { required: true, max: INVOICE_LIMITS.packageName });
    checkText(fail, 'description', values.description, { max: INVOICE_LIMITS.packageDescription });
    const price = parseMoney(values.price);
    if (price === null) fail('price', 'validation.amount');
    return { values, data: { name: values.name, description: orNull(values.description), price }, errors };
};

/**
 * Validates a new invoice (or a change to one): title, issue date, an optional due date (empty
 * means INVOICE_DUE_DAYS after the issue date; never before it), notes and an optional package to
 * start from (looked up by id on the server, never trusted from the form).
 * @param {object} [body] - req.body
 * @returns {{values: {title: string, issued_on: string, due_on: string, notes: string, package_id: string}, data: {title: string, issuedOn: string, dueOn: string|null, notes: string|null, packageId: string|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateInvoice = (body = {}) => {
    const values = {
        title: readText(body.title),
        issued_on: readText(body.issued_on),
        due_on: readText(body.due_on),
        notes: readText(body.notes),
        package_id: readText(body.package_id)
    };
    const { errors, fail } = collectErrors();
    checkText(fail, 'title', values.title, { required: true, max: INVOICE_LIMITS.title });
    requiredDate(fail, 'issued_on', values.issued_on);
    if (values.due_on !== '') {
        if (!isValidDate(values.due_on)) fail('due_on', 'validation.date');
        else if (isValidDate(values.issued_on) && values.due_on < values.issued_on)
            fail('due_on', 'invoices.dueBeforeIssue');
    }
    checkText(fail, 'notes', values.notes, { max: INVOICE_LIMITS.notes });
    if (values.package_id !== '' && !isUuid(values.package_id)) fail('package_id', 'validation.choice');
    return {
        values,
        data: {
            title: values.title,
            issuedOn: values.issued_on,
            dueOn: orNull(values.due_on),
            notes: orNull(values.notes),
            packageId: orNull(values.package_id)
        },
        errors
    };
};

/**
 * Validates an invoice line: what it is, how many and the price of one.
 * @param {object} [body] - req.body
 * @returns {{values: {description: string, quantity: string, unit_price: string}, data: {description: string, quantity: number|null, unitPrice: number|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateInvoiceLine = (body = {}) => {
    const values = {
        description: readText(body.description),
        quantity: readText(body.quantity) || '1',
        unit_price: readText(body.unit_price),
        tax_rate_id: readText(body.tax_rate_id)
    };
    const { errors, fail } = collectErrors();
    checkText(fail, 'description', values.description, { required: true, max: INVOICE_LIMITS.lineDescription });
    if (values.tax_rate_id !== '' && !isUuid(values.tax_rate_id)) fail('tax_rate_id', 'validation.choice');
    const quantity = QUANTITY_PATTERN.test(values.quantity) ? Number(values.quantity) : null;
    if (!quantity) fail('quantity', 'invoices.validation.quantity');
    const unitPrice = parseMoney(values.unit_price);
    if (unitPrice === null) fail('unit_price', 'validation.amount');
    return {
        values,
        data: { description: values.description, quantity, unitPrice, taxRateId: orNull(values.tax_rate_id) },
        errors
    };
};

/**
 * Validates a named tax rate for the planner's library (CLD-035), such as "State sales tax" at 6.25%.
 * @param {object} [body] - req.body
 * @returns {{values: {name: string, rate: string}, data: {name: string, rate: number|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateTaxRate = (body = {}) => {
    const values = { name: readText(body.name), rate: readText(body.rate) };
    const { errors, fail } = collectErrors();
    checkText(fail, 'name', values.name, { required: true, max: INVOICE_LIMITS.taxName });
    const cleaned = values.rate.replace(/[%\s]/g, '');
    let rate = TAX_RATE_PATTERN.test(cleaned) ? Number(cleaned) : null;
    if (!rate || rate > MAX_TAX_PERCENT) {
        fail('rate', 'taxRates.validation.rate', { max: MAX_TAX_PERCENT });
        rate = null;
    }
    return { values, data: { name: values.name, rate }, errors };
};

/**
 * Validates an invoice's discount (CLD-035): a fixed amount or a percentage of the subtotal. An
 * empty value takes the discount off.
 * @param {object} [body] - req.body
 * @returns {{values: {discount_kind: string, discount_value: string}, data: {kind: string|null, value: number|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateDiscount = (body = {}) => {
    const values = {
        discount_kind: readText(body.discount_kind) || 'amount',
        discount_value: readText(body.discount_value)
    };
    const { errors, fail } = collectErrors();
    const kind = readChoice(values.discount_kind, INVOICE_DISCOUNT_KINDS);
    if (!kind) fail('discount_kind', 'validation.choice');
    if (values.discount_value === '') return { values, data: { kind: null, value: null }, errors };
    let value = null;
    if (kind === 'percent') {
        const cleaned = values.discount_value.replace(/[%\s]/g, '');
        value = PERCENT_PATTERN.test(cleaned) ? Number(cleaned) : null;
        if (!value || value > MAX_DISCOUNT_PERCENT) {
            fail('discount_value', 'invoices.validation.percent', { max: MAX_DISCOUNT_PERCENT });
            value = null;
        }
    } else if (kind) {
        value = positiveAmount(fail, 'discount_value', values.discount_value);
    }
    return { values, data: { kind: value === null ? null : kind, value }, errors };
};

/**
 * Validates one installment of the schedule (a deposit, an installment or the final balance).
 * @param {object} [body] - req.body
 * @returns {{values: {label: string, amount: string, due_on: string}, data: {label: string, amount: number|null, dueOn: string}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateInstallment = (body = {}) => {
    const values = { label: readText(body.label), amount: readText(body.amount), due_on: readText(body.due_on) };
    const { errors, fail } = collectErrors();
    checkText(fail, 'label', values.label, { required: true, max: INVOICE_LIMITS.installmentLabel });
    const amount = positiveAmount(fail, 'amount', values.amount);
    requiredDate(fail, 'due_on', values.due_on);
    return { values, data: { label: values.label, amount, dueOn: values.due_on }, errors };
};

/**
 * Validates a payment the planner received, or a refund they gave.
 * @param {object} [body] - req.body
 * @returns {{values: {kind: string, amount: string, received_on: string, method: string, note: string}, data: {kind: string, amount: number|null, receivedOn: string, method: string, note: string|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateInvoicePayment = (body = {}) => {
    const values = {
        kind: readText(body.kind) || 'payment',
        amount: readText(body.amount),
        received_on: readText(body.received_on),
        method: readText(body.method),
        note: readText(body.note)
    };
    const { errors, fail } = collectErrors();
    if (!readChoice(values.kind, INVOICE_PAYMENT_KINDS)) fail('kind', 'validation.choice');
    const amount = positiveAmount(fail, 'amount', values.amount);
    requiredDate(fail, 'received_on', values.received_on);
    if (!readChoice(values.method, INVOICE_PAYMENT_METHODS)) fail('method', 'validation.choice');
    checkText(fail, 'note', values.note, { max: INVOICE_LIMITS.paymentNote });
    return {
        values,
        data: {
            kind: values.kind,
            amount,
            receivedOn: values.received_on,
            method: values.method,
            note: orNull(values.note)
        },
        errors
    };
};

/**
 * Reads the optional reason an invoice is voided.
 * @param {object} [body] - req.body
 * @returns {{values: {reason: string}, data: {reason: string|null}, errors: Array<{field: string, key: string, vars?: object}>}}
 */
const validateVoid = (body = {}) => {
    const values = { reason: readText(body.reason) };
    const { errors, fail } = collectErrors();
    checkText(fail, 'reason', values.reason, { max: INVOICE_LIMITS.voidReason });
    return { values, data: { reason: orNull(values.reason) }, errors };
};

export {
    INVOICE_LIMITS,
    validatePackage,
    validateInvoice,
    validateInvoiceLine,
    validateDiscount,
    validateTaxRate,
    validateInstallment,
    validateInvoicePayment,
    validateVoid
};
