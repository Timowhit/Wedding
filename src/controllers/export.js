import { findExportFiles, readAccountExport, readExportFile, readWeddingExport } from '../models/export.js';
import { toCsv } from '../utils/csv.js';
import { contentDisposition } from '../utils/file-types.js';
import { todayIso } from '../utils/today.js';
import { createZipWriter, safeEntryName } from '../utils/zip.js';

/** Writes to the response, waiting when the client reads slower than the archive is made. */
const writerFor = (res) => async (chunk) => {
    if (!res.write(chunk)) await new Promise((resolve) => res.once('drain', resolve));
};

/**
 * Streams a zip archive. Headers go out first, so an error part-way can no longer become an
 * error page: the connection is cut instead, which the browser reports as a failed download
 * rather than saving a broken archive as if it were whole.
 */
const sendArchive = async (res, fileName, fill) => {
    res.set({
        'Content-Type': 'application/zip',
        'Content-Disposition': contentDisposition(fileName, false),
        'X-Content-Type-Options': 'nosniff',
        // A copy of everything: never kept by the browser or a proxy.
        'Cache-Control': 'private, no-store'
    });
    const zip = createZipWriter(writerFor(res));
    try {
        await fill(zip);
        await zip.finish();
        res.end();
    } catch (error) {
        console.error('Data export failed part-way:', error.message);
        res.destroy();
    }
};

// Each table becomes one CSV file named after it (guests.csv, vendors.csv and so on).
const addTables = (zip) => (name, columns, rows) => zip.addFile(`${name}.csv`, toCsv(columns, rows));

/**
 * GET /settings/export/wedding.zip: the active wedding's data for its owner, as CSV files plus
 * every uploaded file (CLD-060). The route's owner chain is the access check.
 * @type {import('express').RequestHandler}
 */
const downloadWeddingExport = async (req, res) => {
    const weddingId = req.wedding.id;
    await sendArchive(res, `forever-planner-wedding-${todayIso()}.zip`, async (zip) => {
        await readWeddingExport(weddingId, addTables(zip));
        // Files go in one at a time (each at most MAX_FILE_MB), prefixed by id so names never clash.
        for (const file of await findExportFiles(weddingId)) {
            const data = await readExportFile(file.id, weddingId);
            if (data) await zip.addFile(`files/${file.id}-${safeEntryName(file.name, 'file')}`, data);
        }
    });
};

/**
 * GET /settings/export/account.zip: the signed-in person's own data (profile, leads, time,
 * templates and the rest of what their account owns), as CSV files (CLD-060).
 * @type {import('express').RequestHandler}
 */
const downloadAccountExport = async (req, res) => {
    const userId = req.session.user.id;
    await sendArchive(res, `forever-planner-account-${todayIso()}.zip`, (zip) =>
        readAccountExport(userId, addTables(zip))
    );
};

export { downloadWeddingExport, downloadAccountExport };
