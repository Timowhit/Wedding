import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TestClient, realFetch, registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';
import { readZip } from '../helpers/zip.js';

// CLD-060: a wedding's owner downloads the wedding's data, and anyone downloads their own
// account's data, as CSV files in a zip. Scoped like every other read, and no secret leaves.

const WEDDING_ZIP = '/settings/export/wedding.zip';
const ACCOUNT_ZIP = '/settings/export/account.zip';

/** The download as bytes (TestClient reads bodies as text, which would garble a zip). */
const download = async (client, path) => {
    const cookie = [...client.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await realFetch(`${client.baseUrl}${path}`, { headers: { cookie }, redirect: 'manual' });
    return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
};

const csvText = (entries, name) => {
    assert.ok(entries.has(name), `archive has ${name}`);
    return entries.get(name).toString('utf8');
};

describe('data export (CLD-060)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let zoe;
    let viewer;
    let weddingId;
    let otherWeddingId;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const weddingOf = async (email) =>
        (
            await one(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id
                 WHERE u.email = $1 AND wm.role = 'owner';`,
                [email]
            )
        ).wedding_id;
    const join = (wedding, email, role, vendorId = null) =>
        q(
            `INSERT INTO wedding_members (wedding_id, user_id, role, vendor_id) SELECT $1, id, $3, $4 FROM users WHERE email = $2;`,
            [wedding, email, role, vendorId]
        );
    const clientFor = async (name, email, role, vendorId) => {
        const client = await registeredClient(app.baseUrl, name, email);
        await join(weddingId, email, role, vendorId);
        await client.post('/wedding/switch', { wedding_id: weddingId });
        return client;
    };

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        zoe = await registeredClient(app.baseUrl, 'Zoe', 'zoe@example.com');
        weddingId = await weddingOf('ana@example.com');
        otherWeddingId = await weddingOf('zoe@example.com');

        await q(
            `INSERT INTO guests (wedding_id, name, rsvp, rsvp_token) VALUES ($1, 'Bea "B" Lopes, Jr.', 'Confirmed', 'SECRETTOKENBEA'),
                    ($1, '=HYPERLINK("http://evil")', 'Pending', 'SECRETTOKENEVIL'), ($2, 'Zoe guest', 'Confirmed', 'SECRETTOKENZOE');`,
            [weddingId, otherWeddingId]
        );
        const vendor = await one(
            `INSERT INTO vendors (wedding_id, name, category, contract_total) VALUES ($1, 'Bloom & Co', 'Flowers', 120000) RETURNING id;`,
            [weddingId]
        );
        await q(`INSERT INTO vendors (wedding_id, name) VALUES ($1, 'Zoe vendor');`, [otherWeddingId]);
        await q(
            `INSERT INTO vendor_payments (wedding_id, vendor_id, label, amount, due_date) VALUES ($1, $2, 'Deposit', 30000, '2027-03-01');`,
            [weddingId, vendor.id]
        );
        await q(
            `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data)
             VALUES ($1, $2, 'contract', 'Contrato São João.pdf', 'application/pdf', 4, '\\x25504446'::bytea),
                    ($1, NULL, 'other', '../../evil.txt', 'text/plain', 2, 'hi'::bytea),
                    ($3, NULL, 'other', 'zoe-only.txt', 'text/plain', 3, 'zoe'::bytea);`,
            [weddingId, vendor.id, otherWeddingId]
        );
        await q(
            `INSERT INTO leads (user_id, name, email) SELECT id, 'Lead Lia', 'lia@example.com' FROM users WHERE email = 'ana@example.com';`
        );
        await q(
            `INSERT INTO leads (user_id, name, email) SELECT id, 'Zoe lead', 'zl@example.com' FROM users WHERE email = 'zoe@example.com';`
        );
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'editor' FROM users WHERE email = 'zoe@example.com';`,
            [weddingId]
        );
        ana.vendorId = vendor.id;
        viewer = await clientFor('Vik', 'vik@example.com', 'viewer');
    });

    after(() => app?.close());

    it("gives the owner the wedding's data as a zip that is not cached", async () => {
        const response = await download(ana, WEDDING_ZIP);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'application/zip');
        assert.match(
            response.headers.get('content-disposition'),
            /^attachment; filename\*=UTF-8''forever-planner-wedding-\d{4}-\d{2}-\d{2}\.zip$/
        );
        assert.match(response.headers.get('cache-control'), /no-store/);
        const entries = readZip(response.body);
        for (const name of [
            'wedding.csv',
            'members.csv',
            'guests.csv',
            'vendors.csv',
            'vendor-payments.csv',
            'budget.csv',
            'schedule.csv',
            'invoices.csv',
            'files.csv'
        ]) {
            assert.ok(entries.has(name), `has ${name}`);
        }
        const guests = csvText(entries, 'guests.csv');
        assert.ok(guests.startsWith('\uFEFFid,name,'), 'header row first');
        assert.match(guests, /"Bea ""B"" Lopes, Jr\."/);
        assert.match(guests, /"'=HYPERLINK\(""http:\/\/evil""\)"/, 'formula neutralised');
        assert.match(csvText(entries, 'vendor-payments.csv'), /Bloom & Co,Deposit,30000\.00,2027-03-01/);
        assert.match(csvText(entries, 'members.csv'), /zoe@example\.com,editor/);
    });

    it('puts every uploaded file in, with safe names, byte for byte', async () => {
        const entries = readZip((await download(ana, WEDDING_ZIP)).body);
        const files = [...entries.keys()].filter((name) => name.startsWith('files/'));
        assert.equal(files.length, 2);
        const pdf = files.find((name) => name.endsWith('-Contrato São João.pdf'));
        assert.ok(pdf, 'the UTF-8 name is kept');
        assert.equal(entries.get(pdf).toString('latin1'), '%PDF');
        const evil = files.find((name) => name.endsWith('evil.txt'));
        assert.ok(!evil.slice('files/'.length).includes('/'), 'no folder can be climbed out of');
        assert.equal(entries.get(evil).toString(), 'hi');
    });

    it('leaves out other weddings and every secret', async () => {
        const archive = (await download(ana, WEDDING_ZIP)).body.toString('latin1');
        for (const leak of [
            'SECRETTOKEN',
            'Zoe guest',
            'Zoe vendor',
            'zoe-only',
            'rsvp_token',
            'password',
            'calendar_token',
            'stripe'
        ]) {
            assert.ok(!archive.includes(leak), `no ${leak}`);
        }
    });

    it('refuses everyone but the owner', async () => {
        // Zoe owns her own wedding and is an editor in Ana's.
        await zoe.post('/wedding/switch', { wedding_id: weddingId });
        const client = await clientFor('Cora', 'cora@example.com', 'client');
        const vendor = await clientFor('Flo', 'flo@example.com', 'vendor', ana.vendorId);
        for (const [who, member] of [
            ['editor', zoe],
            ['viewer', viewer],
            ['client', client],
            ['vendor', vendor]
        ]) {
            const response = await download(member, WEDDING_ZIP);
            assert.notEqual(response.status, 200, `${who} is refused`);
            assert.ok(!response.body.toString('latin1').includes('Bea'), `${who} sees no guest`);
        }
        // Back in her own wedding, Zoe is its owner and gets that one, without Ana's guests.
        await zoe.post('/wedding/switch', { wedding_id: otherWeddingId });
        const own = readZip((await download(zoe, WEDDING_ZIP)).body);
        assert.match(csvText(own, 'guests.csv'), /Zoe guest/);
        assert.doesNotMatch(csvText(own, 'guests.csv'), /Bea/);
    });

    it('sends a signed-out visitor to sign in', async () => {
        const visitor = new TestClient(app.baseUrl);
        for (const path of [WEDDING_ZIP, ACCOUNT_ZIP]) {
            const response = await visitor.get(path);
            assert.equal(response.status, 302);
            assert.match(response.location, /^\/login/);
        }
    });

    it("gives each person their own account's data and nobody else's, without secrets", async () => {
        const response = await download(ana, ACCOUNT_ZIP);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-disposition'), /forever-planner-account-\d{4}-\d{2}-\d{2}\.zip/);
        const entries = readZip(response.body);
        assert.match(csvText(entries, 'profile.csv'), /ana@example\.com/);
        assert.match(csvText(entries, 'leads.csv'), /Lead Lia/);
        assert.match(csvText(entries, 'weddings.csv'), /owner/);
        const archive = response.body.toString('latin1');
        for (const leak of ['Zoe lead', 'zoe@example.com', 'password', '$argon', '$2b$', 'token', 'stripe']) {
            assert.ok(!archive.includes(leak), `no ${leak}`);
        }
    });

    it('links the downloads from settings, the wedding one for the owner only', async () => {
        const page = (await ana.get('/settings')).body;
        assert.match(page, /href="\/settings\/export\/wedding\.zip"/);
        assert.match(page, /href="\/settings\/export\/account\.zip"/);
        const viewerPage = (await viewer.get('/settings')).body;
        assert.doesNotMatch(viewerPage, /export\/wedding\.zip/);
        assert.match(viewerPage, /export\/account\.zip/);
    });
});
