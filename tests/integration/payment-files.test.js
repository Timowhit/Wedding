import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

describe('a receipt on a vendor payment, and files by vendor (REQ-119)', { skip: skipWithoutDb }, () => {
    let app;
    let ana;
    let oli;
    let weddingId;
    let bloom;
    let band;
    let receipt;
    let bandFile;
    let foreignFile;
    const q = (sql, params) => app.pool.query(sql, params);
    const one = async (sql, params) => (await q(sql, params)).rows[0];
    const weddingOf = async (email) =>
        (
            await one(
                `SELECT wm.wedding_id AS id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = $1;`,
                [email]
            )
        ).id;
    const vendor = async (wedding, name) =>
        (await one('INSERT INTO vendors (wedding_id, name) VALUES ($1, $2) RETURNING id;', [wedding, name])).id;
    const file = async (wedding, vendorId, name, kind = 'other') =>
        (
            await one(
                `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data)
                 VALUES ($1, $2, $3, $4, 'application/pdf', 4, '\\x25504446') RETURNING id;`,
                [wedding, vendorId, kind, name]
            )
        ).id;
    const add = (fields = {}) =>
        ana.post(`/vendors/${bloom}/payments`, { label: 'Deposit', amount: '600', file_id: receipt, ...fields });
    const payment = () => one('SELECT id, label, file_id FROM vendor_payments;');

    before(async () => {
        app = await startTestApp();
        ana = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        oli = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = await weddingOf('ana@example.com');
        bloom = await vendor(weddingId, 'Bloom');
        band = await vendor(weddingId, 'The Tides');
        await vendor(weddingId, 'No files yet');
        const other = await weddingOf('oli@example.com');
        foreignFile = await file(other, await vendor(other, 'Foreign'), 'foreign.pdf');
    });
    beforeEach(async () => {
        await q('DELETE FROM vendor_payments;');
        await q('DELETE FROM wedding_files WHERE wedding_id = $1;', [weddingId]);
        receipt = await file(weddingId, bloom, 'receipt-600.pdf');
        bandFile = await file(weddingId, band, 'band.pdf', 'contract');
    });
    after(() => app?.close());

    it('is attached when adding, shown on the payment, and changed or removed when editing', async () => {
        assert.equal((await add()).status, 302);
        const { id, file_id: fileId } = await payment();
        assert.equal(fileId, receipt);
        const page = (await ana.get(`/vendors/${bloom}`)).body;
        assert.match(page, new RegExp(`href="/files/${receipt}">Receipt or invoice: receipt-600.pdf`));
        const form = (await ana.get(`/payments/${id}/edit`)).body;
        assert.match(form, new RegExp(`<option value="${receipt}" selected>`));
        assert.doesNotMatch(form, /band\.pdf/);

        await ana.post(`/payments/${id}/paid`, { paid: '1' });
        assert.equal((await payment()).file_id, receipt, 'marking paid keeps it');
        await ana.post(`/payments/${id}/edit`, { label: 'Deposit', amount: '600', file_id: '' });
        assert.equal((await payment()).file_id, null);
    });

    it('refuses another vendor’s file, another wedding’s, and nonsense', async () => {
        for (const forged of [bandFile, foreignFile, 'not-an-id']) {
            const refused = await add({ file_id: forged });
            assert.equal(refused.status, 400, forged);
            assert.match(refused.body, /id="payment-amount"[^>]*value="600"/, 'the form keeps what was typed');
        }
        assert.equal(await payment(), undefined);
        await add({ file_id: '' });
        const { id } = await payment();
        assert.equal(
            (await ana.post(`/payments/${id}/edit`, { label: 'X', amount: '600', file_id: bandFile })).status,
            400
        );
        assert.equal((await payment()).file_id, null);
    });

    it('deleting the file keeps the payment', async () => {
        await add();
        await ana.post(`/files/${receipt}/delete`);
        const left = await payment();
        assert.equal(left.label, 'Deposit');
        assert.equal(left.file_id, null);
        assert.match((await ana.get(`/vendors/${bloom}`)).body, /first add it under this vendor/);
    });

    it('the files page filters by vendor, together with the kind', async () => {
        await file(weddingId, bloom, 'bloom-contract.pdf', 'contract');
        const all = (await ana.get('/files')).body;
        assert.match(all, /receipt-600\.pdf/);
        assert.match(all, /band\.pdf/);
        const filter = all.match(/<select id="files-vendor"[\s\S]*?<\/select>/)[0];
        assert.match(filter, /Bloom/);
        assert.doesNotMatch(filter, /No files yet|Foreign/);

        const mine = (await ana.get(`/files?vendor=${bloom}`)).body;
        assert.match(mine, /receipt-600\.pdf/);
        assert.doesNotMatch(mine, /band\.pdf/);
        assert.match(mine, new RegExp(`href="/files\\?kind=contract&amp;vendor=${bloom}"`));
        const both = (await ana.get(`/files?kind=contract&vendor=${bloom}`)).body;
        assert.match(both, /bloom-contract\.pdf/);
        assert.doesNotMatch(both, /receipt-600\.pdf|band\.pdf/);
        // A vendor of another wedding, or nonsense, filters nothing.
        for (const other of [foreignFile, 'x']) {
            assert.match((await ana.get(`/files?vendor=${other}`)).body, /band\.pdf/);
        }
        assert.doesNotMatch((await oli.get(`/files?vendor=${bloom}`)).body, /receipt-600\.pdf/);
    });
});
