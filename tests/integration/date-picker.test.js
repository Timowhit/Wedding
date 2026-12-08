import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { DICTIONARIES, SUPPORTED_LANGUAGES } from '../../src/i18n/index.js';

const unescapeAttribute = (value) =>
    value
        .replace(/&#34;/g, '"')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');

/** The strings public/js/date-picker.js reads from <body data-picker-text>. */
const pickerText = (html) => {
    const match = html.match(/<body[^>]*\sdata-picker-text="([^"]*)"/);
    return match ? JSON.parse(unescapeAttribute(match[1])) : null;
};

describe('date and time pickers (CLD-067)', { skip: skipWithoutDb }, () => {
    let app;

    before(async () => {
        app = await startTestApp();
    });
    after(() => app?.close());

    it('every page carries the picker script and its strings in the visitor’s language', async () => {
        for (const lang of SUPPORTED_LANGUAGES) {
            const visitor = new TestClient(app.baseUrl);
            const page = (await visitor.request('/login', { headers: { 'accept-language': lang } })).body;
            assert.match(page, /<script src="\/js\/date-picker\.js\?v=[0-9a-f]+" defer><\/script>/, lang);
            const text = pickerText(page);
            assert.ok(text, `${lang}: data-picker-text`);
            const dictionary = DICTIONARIES[lang];
            for (const [name, value] of Object.entries(text)) assert.equal(value, dictionary[`picker.${name}`], lang);
            assert.equal(Object.keys(text).length, 10, lang);
            // The script fills {field} with the field's label.
            assert.match(text.chooseDate, /\{field\}/, lang);
            assert.match(text.chooseTime, /\{field\}/, lang);
        }
    });

    it('the fields stay native inputs and keep what was typed after a validation error', async () => {
        const ana = await registeredClient(app.baseUrl, 'Ana', 'ana-picker@example.com');
        const page = await ana.post('/appointments', {
            title: '',
            starts_on: '2027-06-11',
            starts_at: '19:30',
            ends_at: '21:00'
        });
        assert.equal(page.status, 400);
        assert.match(page.body, /<input type="date" id="starts_on" name="starts_on" required value="2027-06-11"/);
        assert.match(page.body, /<input type="time" id="starts_at" name="starts_at" value="19:30"/);
        assert.match(page.body, /<input type="time" id="ends_at" name="ends_at" value="21:00"/);
        assert.ok(pickerText(page.body), 'the picker strings are on signed-in pages too');
    });
});
