import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registeredClient, skipWithoutDb, startTestApp } from '../helpers/app.js';

const textOf = (html) =>
    html
        .replace(/<[^>]+>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');

describe('vendor availability and proposals', { skip: skipWithoutDb }, () => {
    let app;
    let owner;
    let viewer;
    let outsider;
    let weddingId;
    let florist;
    let band;
    const q = (sql, params) => app.pool.query(sql, params);
    const proposalId = async (title) =>
        (await q(`SELECT id FROM vendor_proposals WHERE title = $1;`, [title])).rows[0]?.id;

    before(async () => {
        app = await startTestApp();
        owner = await registeredClient(app.baseUrl, 'Ana', 'ana@example.com');
        viewer = await registeredClient(app.baseUrl, 'Vik', 'vik@example.com');
        outsider = await registeredClient(app.baseUrl, 'Oli', 'oli@example.com');
        weddingId = (
            await q(
                `SELECT wm.wedding_id FROM wedding_members wm JOIN users u ON u.id = wm.user_id WHERE u.email = 'ana@example.com';`
            )
        ).rows[0].wedding_id;
        await q(
            `INSERT INTO wedding_members (wedding_id, user_id, role) SELECT $1, id, 'viewer' FROM users WHERE email = 'vik@example.com';`,
            [weddingId]
        );
        await viewer.get('/');
        await viewer.post('/wedding/switch', { wedding_id: weddingId, return_to: '/' });
        florist = (
            await q(`INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'Bloom', 'Florist') RETURNING id;`, [
                weddingId
            ])
        ).rows[0].id;
        band = (
            await q(
                `INSERT INTO vendors (wedding_id, name, category) VALUES ($1, 'The Tides', 'DJ / Band') RETURNING id;`,
                [weddingId]
            )
        ).rows[0].id;
        await owner.get(`/vendors/${florist}`);
    });
    after(() => app?.close());

    it('records whether a vendor is free on the day, or holding it until a date', async () => {
        const held = await owner.post(`/vendors/${florist}/availability`, {
            availability: 'hold',
            hold_until: '2027-01-15'
        });
        assert.equal(held.location, `/vendors/${florist}`);
        assert.match(
            textOf((await owner.get(`/vendors/${florist}`)).body),
            /Holding your date until Friday, January 15, 2027/
        );
        await owner.post(`/vendors/${band}/availability`, { availability: 'unavailable' });
        const list = textOf((await owner.get('/vendors')).body);
        assert.match(list, /Not available/);
        assert.match(list, /Holding your date/);
    });

    it('a hold needs its end date; unknown choices are refused', async () => {
        const noDate = await owner.post(`/vendors/${florist}/availability`, { availability: 'hold' });
        assert.equal(noDate.status, 400);
        assert.doesNotMatch(noDate.body, /field\.[a-z_]+/, 'errors are labelled in words');
        assert.equal((await owner.post(`/vendors/${florist}/availability`, { availability: 'maybe' })).status, 400);
    });

    it('adds a proposal with an amount, an expiry and a file of this vendor', async () => {
        const file = (
            await q(
                `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data)
                 VALUES ($1, $2, 'other', 'quote.pdf', 'application/pdf', 4, '\\x25504446') RETURNING id;`,
                [weddingId, florist]
            )
        ).rows[0].id;
        const added = await owner.post(`/vendors/${florist}/proposals`, {
            title: 'Full package',
            amount: '2,400',
            valid_until: '2036-02-01',
            file_id: file,
            notes: 'Arch, bouquets and centrepieces'
        });
        assert.equal(added.location, `/vendors/${florist}`);
        const page = await owner.get(`/vendors/${florist}`);
        const text = textOf(page.body);
        assert.match(text, /Full package/);
        assert.match(text, /\$2,400\.00/);
        assert.match(text, /Valid until Friday, February 1, 2036/);
        assert.match(page.body, new RegExp(`href="/files/${file}"`));
    });

    it('refuses a file from another vendor, and needs a title', async () => {
        const otherFile = (
            await q(
                `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data)
                 VALUES ($1, $2, 'other', 'band.pdf', 'application/pdf', 4, '\\x25504446') RETURNING id;`,
                [weddingId, band]
            )
        ).rows[0].id;
        const wrongFile = await owner.post(`/vendors/${florist}/proposals`, {
            title: 'Sneaky',
            file_id: otherFile,
            valid_until: 'soon'
        });
        assert.equal(wrongFile.status, 400);
        assert.doesNotMatch(wrongFile.body, /field\.[a-z_]+/, 'errors are labelled in words');
        const noTitle = await owner.post(`/vendors/${florist}/proposals`, { title: '', amount: '300' });
        assert.equal(noTitle.status, 400);
        assert.match(noTitle.body, /value="300"/);
        assert.equal(await proposalId('Sneaky'), undefined);
    });

    it('says a received proposal past its date has expired, on the vendor and compare pages (CLD-013)', async () => {
        await q(
            `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, valid_until, status)
             VALUES ($1, $2, 'Old quote', '2020-03-02', 'received'), ($1, $2, 'Old accepted quote', '2020-03-03', 'accepted');`,
            [weddingId, band]
        );
        try {
            const vendorPage = textOf((await owner.get(`/vendors/${band}`)).body);
            assert.match(vendorPage, /Expired on Monday, March 2, 2020/);
            assert.match(vendorPage, /Valid until Tuesday, March 3, 2020/, 'an accepted one is not called expired');
            const compare = textOf((await owner.get('/vendors/compare?category=DJ%20%2F%20Band')).body);
            assert.match(compare, /Expired on/);
        } finally {
            await q(`DELETE FROM vendor_proposals WHERE title IN ('Old quote', 'Old accepted quote');`);
        }
    });

    it('a file deleted while the form is sent gives a message, not an error page (CLD-005)', async () => {
        const file = (
            await q(
                `INSERT INTO wedding_files (wedding_id, vendor_id, kind, name, content_type, size, data)
                 VALUES ($1, $2, 'other', 'gone.pdf', 'application/pdf', 4, '\\x25504446') RETURNING id;`,
                [weddingId, florist]
            )
        ).rows[0].id;
        // Deletes the file between the controller's check and the insert, as another tab would.
        await q(`CREATE FUNCTION test_delete_file() RETURNS trigger AS $$
                 BEGIN DELETE FROM wedding_files WHERE id = NEW.file_id; RETURN NEW; END $$ LANGUAGE plpgsql;
                 CREATE TRIGGER test_delete_file BEFORE INSERT ON vendor_proposals
                 FOR EACH ROW EXECUTE FUNCTION test_delete_file();`);
        try {
            const raced = await owner.post(`/vendors/${florist}/proposals`, {
                title: 'Raced quote',
                amount: '900',
                file_id: file
            });
            assert.equal(raced.status, 400);
            assert.match(textOf(raced.body), /That file was just deleted\. Choose another file, or none\./);
            assert.match(raced.body, /value="Raced quote"/, 'what was typed is kept');
            assert.equal(await proposalId('Raced quote'), undefined);
        } finally {
            await q('DROP TRIGGER test_delete_file ON vendor_proposals; DROP FUNCTION test_delete_file();');
        }
    });

    it('accepts or declines a proposal; proposal amounts never count as money spent', async () => {
        const before = (await owner.get('/budget')).body;
        const id = await proposalId('Full package');
        await owner.post(`/proposals/${id}/status`, { status: 'accepted' });
        assert.equal((await q(`SELECT status FROM vendor_proposals WHERE id = $1;`, [id])).rows[0].status, 'accepted');
        assert.match(textOf((await owner.get(`/vendors/${florist}`)).body), /Accepted/);
        assert.equal(textOf((await owner.get('/budget')).body).includes('2,400'), textOf(before).includes('2,400'));
        assert.equal((await owner.post(`/proposals/${id}/status`, { status: 'eaten' })).status, 400);
    });

    it("accepting one quote declines the vendor's other open quotes, not another vendor's (CLD-006)", async () => {
        const other = (
            await q(
                `INSERT INTO vendors (wedding_id, name) SELECT wedding_id, 'Other Florist' FROM vendors WHERE id = $1 RETURNING id;`,
                [florist]
            )
        ).rows[0].id;
        await q(
            `INSERT INTO vendor_proposals (wedding_id, vendor_id, title, status)
             SELECT wedding_id, id, t.title, t.status FROM vendors,
                    (VALUES ('Quote A', 'received'), ('Quote B', 'received'), ('Quote C', 'accepted')) AS t(title, status)
             WHERE id = $1
             UNION ALL
             SELECT wedding_id, id, 'Rival quote', 'received' FROM vendors WHERE id = $2;`,
            [florist, other]
        );
        try {
            await owner.get(`/vendors/${florist}`);
            await owner.post(`/proposals/${await proposalId('Quote A')}/status`, { status: 'accepted' });
            const statuses = Object.fromEntries(
                (
                    await q(
                        `SELECT title, status FROM vendor_proposals WHERE title IN ('Quote A', 'Quote B', 'Quote C', 'Rival quote');`
                    )
                ).rows.map((row) => [row.title, row.status])
            );
            assert.deepEqual(statuses, {
                'Quote A': 'accepted',
                'Quote B': 'declined',
                'Quote C': 'accepted',
                'Rival quote': 'received'
            });
        } finally {
            await q(`DELETE FROM vendor_proposals WHERE title IN ('Quote A', 'Quote B', 'Quote C', 'Rival quote');`);
            await q(`DELETE FROM vendors WHERE id = $1;`, [other]);
        }
    });

    it('viewers only read; another wedding gets 404', async () => {
        const id = await proposalId('Full package');
        const asViewer = await viewer.get(`/vendors/${florist}`);
        assert.match(textOf(asViewer.body), /Full package/);
        assert.doesNotMatch(asViewer.body, /action="\/vendors\/[^"]+\/proposals"/);
        await viewer.post(`/proposals/${id}/delete`, {});
        assert.ok(await proposalId('Full package'));

        await outsider.get('/');
        assert.equal((await outsider.post(`/proposals/${id}/status`, { status: 'declined' })).status, 404);
        assert.equal((await outsider.post(`/proposals/${id}/delete`, {})).status, 404);
        assert.equal(
            (await outsider.post(`/vendors/${florist}/availability`, { availability: 'available' })).status,
            404
        );

        await owner.post(`/proposals/${id}/delete`, {});
        assert.equal(await proposalId('Full package'), undefined);
    });
});
