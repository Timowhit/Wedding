import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

// A page shown again after a failed POST can sit at an address that only takes POSTs. Its other
// forms (language, wedding menu, return-to fields) must not send people back there (CLD-037).
describe('forms on a page shown again after a mistake', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    const returnTos = (html) => [...html.matchAll(/name="return_to" value="([^"]*)"/g)].map((m) => m[1]);

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        await ana.get('/settings');
    });
    after(() => app?.close());

    it('go back to the page the person came from, not the POST-only address', async () => {
        const response = await ana.post('/settings/password', {
            current_password: '',
            new_password: 'x',
            confirm_password: 'y',
            return_to: '/settings?tab=account'
        });
        assert.ok(response.status >= 400 && response.status < 500, String(response.status));
        const targets = returnTos(response.body);
        assert.ok(targets.length > 0, 'the page has return-to fields');
        assert.ok(!targets.includes('/settings/password'), targets.join(', '));
        assert.ok(targets.includes('/settings?tab=account'));
    });

    it('an outside or missing address is never used', async () => {
        await ana.get('/settings');
        const outside = await ana.post('/settings/password', {
            current_password: '',
            new_password: 'x',
            confirm_password: 'y',
            return_to: '//evil.example/'
        });
        assert.ok(!returnTos(outside.body).some((target) => target.includes('evil')));
    });
});
