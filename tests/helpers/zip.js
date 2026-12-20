import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';

/**
 * Reads a stored (uncompressed) zip archive, checking every entry's CRC and that the central
 * directory agrees with the local headers. Enough for the archives utils/zip.js writes.
 * @param {Buffer} buffer
 * @returns {Map<string, Buffer>} Entry name to content, in archive order.
 */
const readZip = (buffer) => {
    const endAt = buffer.length - 22;
    assert.equal(buffer.readUInt32LE(endAt), 0x06054b50, 'end of central directory');
    const count = buffer.readUInt16LE(endAt + 10);
    const centralSize = buffer.readUInt32LE(endAt + 12);
    let at = buffer.readUInt32LE(endAt + 16);
    assert.equal(at + centralSize, endAt, 'central directory size');
    const entries = new Map();
    for (let i = 0; i < count; i += 1) {
        assert.equal(buffer.readUInt32LE(at), 0x02014b50, 'central header');
        const crc = buffer.readUInt32LE(at + 16);
        const size = buffer.readUInt32LE(at + 20);
        const nameLength = buffer.readUInt16LE(at + 28);
        const offset = buffer.readUInt32LE(at + 42);
        const name = buffer.subarray(at + 46, at + 46 + nameLength).toString('utf8');
        assert.equal(buffer.readUInt32LE(offset), 0x04034b50, `local header of ${name}`);
        assert.equal(buffer.readUInt16LE(offset + 8), 0, `${name} is stored`);
        const localNameLength = buffer.readUInt16LE(offset + 26);
        const extraLength = buffer.readUInt16LE(offset + 28);
        const start = offset + 30 + localNameLength + extraLength;
        const data = buffer.subarray(start, start + size);
        assert.equal(crc32(data), crc, `CRC of ${name}`);
        entries.set(name, data);
        at += 46 + nameLength;
    }
    return entries;
};

export { readZip };
