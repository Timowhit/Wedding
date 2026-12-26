import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ACTIVITY_SECTIONS, ACTIVITY_SETTINGS_KEYS } from '../../src/constants.js';

/**
 * Every success message is either logged in the wedding's activity log (its section is in
 * ACTIVITY_SECTIONS) or deliberately left out, listed here with the reason (CLD-011). A new
 * section fails this test until someone decides which it is.
 */
const UNLOGGED_SECTIONS = Object.freeze({
    // The person's own account and pages: never in a wedding's log.
    agency: 'personal',
    auth: 'personal',
    automationStarter: 'personal',
    automations: 'personal',
    billing: 'personal',
    calendar: 'personal',
    celebrate: 'personal',
    feedback: 'personal',
    inquiryForm: 'personal',
    leads: 'personal',
    library: 'personal',
    navSettings: 'personal',
    notify: 'personal',
    packages: 'personal',
    planner: 'personal',
    plannerSetup: 'personal',
    settings: 'personal',
    settingsLayout: 'personal',
    taxRates: 'personal',
    templates: 'personal',
    time: 'personal',
    trial: 'personal',
    vendorTaskPrefs: 'personal',
    // Public pages: no signed-in wedding member to name.
    rsvpPage: 'public',
    // Creating or opening a wedding: nothing in it changed. The wedding's own details, members
    // and invites from these sections are logged one message at a time (ACTIVITY_SETTINGS_KEYS).
    invite: 'personal',
    wedding: 'personal'
});

const SOURCE_DIR = new URL('../../src/', import.meta.url).pathname;

const sourceFiles = (dir) =>
    readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return sourceFiles(path);
        return entry.name.endsWith('.js') ? [path] : [];
    });

/** The message keys written as literals in each `setFlash(req, 'success', …)` call, with their file. */
const successKeys = () =>
    sourceFiles(SOURCE_DIR).flatMap((path) => {
        const text = readFileSync(path, 'utf8');
        return [...text.matchAll(/setFlash\(\s*req,\s*'success',([\s\S]*?)\);/g)].flatMap((call) =>
            [...call[1].matchAll(/'([a-zA-Z]+)\.[a-zA-Z0-9.]+'/g)].map((key) => ({
                key: key[0].slice(1, -1),
                section: key[1],
                file: path.slice(SOURCE_DIR.length)
            }))
        );
    });

describe('activity log coverage (CLD-011)', () => {
    it('finds the success messages it checks', () => {
        assert.ok(successKeys().length > 100, 'the scan still finds setFlash calls');
    });

    it('lists every success message’s section as logged or left out on purpose', () => {
        const unclassified = successKeys().filter(
            ({ section }) => !(section in ACTIVITY_SECTIONS) && !(section in UNLOGGED_SECTIONS)
        );
        assert.deepEqual(
            unclassified.map(({ key, file }) => `${key} (${file})`),
            [],
            'add the section to ACTIVITY_SECTIONS (logged) or to UNLOGGED_SECTIONS in this test (with why)'
        );
    });

    it('names no section as both logged and left out, and no section that is gone', () => {
        const used = new Set(successKeys().map(({ section }) => section));
        assert.deepEqual(
            Object.keys(UNLOGGED_SECTIONS).filter((section) => section in ACTIVITY_SECTIONS),
            []
        );
        assert.deepEqual(
            Object.keys(UNLOGGED_SECTIONS).filter((section) => !used.has(section)),
            []
        );
    });

    it('logs settings messages one at a time only while the code still sets them', () => {
        // Some are set with `sent ? 'success' : 'info'`, which successKeys does not read.
        const source = sourceFiles(join(SOURCE_DIR, 'controllers'))
            .map((path) => readFileSync(path, 'utf8'))
            .join('\n');
        assert.deepEqual(
            Object.keys(ACTIVITY_SETTINGS_KEYS).filter((key) => !source.includes(`'${key}'`)),
            []
        );
    });
});
