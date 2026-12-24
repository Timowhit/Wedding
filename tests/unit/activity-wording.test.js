import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIVITY_SECTIONS, ACTIVITY_SETTINGS_KEYS, ACTIVITY_WORDING } from '../../src/constants.js';
import { DEFAULT_LANGUAGE, DICTIONARIES } from '../../src/i18n/index.js';
import { activityWording, readerVars, withRawVars } from '../../src/utils/activity-wording.js';

const en = DICTIONARIES[DEFAULT_LANGUAGE];

describe('activity log wording (CLD-011)', () => {
    it('uses the log wording when every value it names was logged', () => {
        assert.equal(activityWording('guests.removed', { name: 'Bea' }, en), 'activity.log.guestRemoved');
        assert.equal(activityWording('colors.appOn', {}, en), 'activity.log.coloursOn', 'needs no values');
    });

    it('keeps the message for older entries without the value, or with an empty one', () => {
        assert.equal(activityWording('guests.removed', {}, en), 'guests.removed');
        assert.equal(activityWording('guests.removed', null, en), 'guests.removed');
        assert.equal(activityWording('guests.removed', { name: '' }, en), 'guests.removed');
        assert.equal(activityWording('guests.added', { name: 'Bea' }, en), 'guests.added', 'no log wording');
    });

    it('every log wording replaces a logged message and exists in all four languages', () => {
        for (const [key, wording] of Object.entries(ACTIVITY_WORDING)) {
            assert.ok(key.split('.')[0] in ACTIVITY_SECTIONS || key in ACTIVITY_SETTINGS_KEYS, `${key} is not logged`);
            assert.ok(key in en, `${key} is not a message`);
            for (const [lang, dictionary] of Object.entries(DICTIONARIES))
                assert.ok(wording in dictionary, `${wording} missing in ${lang}`);
            assert.doesNotMatch(en[wording], /\byou(r)?\b/i, `${wording} talks to the reader`);
        }
    });

    it('keeps the key behind a translated value, and translates it again for each reader', () => {
        const vars = withRawVars({ name: 'Room 2', n: 3 }, { name: { key: 'layout.roomN', vars: { n: 2 } }, n: null });
        assert.deepEqual(vars, { name: 'Room 2', n: 3, _raw: { name: { key: 'layout.roomN', vars: { n: 2 } } } });
        assert.deepEqual(
            withRawVars({ name: 'Terrace' }, { name: null }),
            { name: 'Terrace' },
            'typed names add nothing'
        );
        const spanish = (key, values) => `${key}:${values.n}`;
        assert.deepEqual(readerVars(vars, spanish), { name: 'layout.roomN:2', n: 3 });
        assert.deepEqual(readerVars({ name: 'Old entry' }, spanish), { name: 'Old entry' }, 'older entries unchanged');
        assert.deepEqual(readerVars(null, spanish), {});
        assert.deepEqual(readerVars({ name: 'x', _raw: 'junk' }, spanish), { name: 'x' });
    });
});
