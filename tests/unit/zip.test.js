import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createZipWriter, safeEntryName } from '../../src/utils/zip.js';
import { readZip } from '../helpers/zip.js';

const build = async (files, modified) => {
    const chunks = [];
    const zip = createZipWriter((chunk) => chunks.push(chunk), modified);
    for (const [name, content] of files) await zip.addFile(name, content);
    await zip.finish();
    return Buffer.concat(chunks);
};

/** True when the system's unzip is installed (it is on CI's Ubuntu runners). */
const hasUnzip = (() => {
    try {
        execFileSync('unzip', ['-v'], { stdio: 'ignore' });
        return true;
    } catch {
        return false;
    }
})();

describe('zip writer for data exports (CLD-060)', () => {
    it('writes entries that read back byte for byte, UTF-8 names included', async () => {
        const binary = Buffer.from([0, 1, 2, 255, 254, 10, 13]);
        const archive = await build([
            ['guests.csv', 'name\r\nZoë\r\n'],
            ['files/1-Ação 💍.pdf', binary]
        ]);
        const entries = readZip(archive);
        assert.deepEqual([...entries.keys()], ['guests.csv', 'files/1-Ação 💍.pdf']);
        assert.equal(entries.get('guests.csv').toString('utf8'), 'name\r\nZoë\r\n');
        assert.deepEqual(entries.get('files/1-Ação 💍.pdf'), binary);
    });

    it('makes a valid archive with no entries', async () => {
        assert.equal(readZip(await build([])).size, 0);
    });

    it('stamps the given date in UTC', async () => {
        const archive = await build([['a.txt', 'a']], new Date('2027-06-05T14:30:10Z'));
        const time = archive.readUInt16LE(10);
        const day = archive.readUInt16LE(12);
        assert.deepEqual([time >> 11, (time >> 5) & 63, (time & 31) * 2], [14, 30, 10]);
        assert.deepEqual([(day >> 9) + 1980, (day >> 5) & 15, day & 31], [2027, 6, 5]);
    });

    it('is accepted by the system unzip', { skip: hasUnzip ? false : 'unzip is not installed' }, async () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'fp-zip-'));
        try {
            const file = path.join(dir, 'export.zip');
            writeFileSync(
                file,
                await build([
                    ['wedding.csv', 'name\r\n'],
                    ['files/x.bin', Buffer.alloc(70000, 7)]
                ])
            );
            const report = execFileSync('unzip', ['-t', file], { encoding: 'utf8' });
            assert.match(report, /No errors detected/);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('makes file names safe: no folders, control or reserved characters, never empty', () => {
        assert.equal(safeEntryName('../../etc/passwd', 'file'), '_.._etc_passwd');
        assert.equal(safeEntryName('a\\b:c*d?e"f<g>h|i\u0000j', 'file'), 'a_b_c_d_e_f_g_h_i_j');
        assert.equal(safeEntryName('...hidden', 'file'), 'hidden');
        assert.equal(safeEntryName('', 'file'), 'file');
        assert.equal(safeEntryName(null, 'file'), 'file');
        assert.equal(safeEntryName('x'.repeat(300), 'file').length, 120);
        assert.equal(safeEntryName('Contrato São João.pdf', 'file'), 'Contrato São João.pdf');
    });
});
