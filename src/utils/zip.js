/**
 * A minimal ZIP writer for data exports: stored entries (no compression), written one at a time
 * to a stream so a wedding's files never have to sit in memory together. No dependency: Node
 * provides the CRC-32. Archives stay far below ZIP's 4 GB and 65,535-entry limits (a wedding's
 * files are capped by MAX_WEDDING_FILES_MB).
 */
import { crc32 } from 'node:zlib';

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const ZIP_VERSION = 20; // 2.0: the oldest version every unzip tool reads
const UTF8_NAMES = 0x0800; // general-purpose flag bit 11: names are UTF-8
const STORED = 0;
const DOS_EPOCH_YEAR = 1980;
const LOCAL_HEADER_BYTES = 30;
const CENTRAL_HEADER_BYTES = 46;
const END_BYTES = 22;
const MAX_ENTRY_NAME = 120;
// Folders, control characters and the characters Windows refuses in a file name.
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARACTERS = /[\u0000-\u001f\u007f/\\:*?"<>|]/g;

/** A date as the MS-DOS time and date fields ZIP uses, in UTC (two-second steps). */
const dosDateTime = (date) => {
    const year = Math.max(date.getUTCFullYear(), DOS_EPOCH_YEAR);
    return {
        time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | Math.floor(date.getUTCSeconds() / 2),
        day: ((year - DOS_EPOCH_YEAR) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate()
    };
};

/**
 * Starts an archive written through `write`.
 * @param {(chunk: Buffer) => void|Promise<void>} write - Receives the archive's bytes in order.
 * @param {Date} [modified] - The date stamped on every entry.
 * @returns {{addFile: (name: string, content: Buffer|string) => Promise<void>, finish: () => Promise<void>}}
 */
const createZipWriter = (write, modified = new Date()) => {
    const { time, day } = dosDateTime(modified);
    const entries = [];
    let offset = 0;

    const emit = async (buffer) => {
        await write(buffer);
        offset += buffer.length;
    };

    const addFile = async (name, content) => {
        const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
        const nameBytes = Buffer.from(name, 'utf8');
        const crc = crc32(data);
        const header = Buffer.alloc(LOCAL_HEADER_BYTES);
        header.writeUInt32LE(LOCAL_HEADER, 0);
        header.writeUInt16LE(ZIP_VERSION, 4);
        header.writeUInt16LE(UTF8_NAMES, 6);
        header.writeUInt16LE(STORED, 8);
        header.writeUInt16LE(time, 10);
        header.writeUInt16LE(day, 12);
        header.writeUInt32LE(crc, 14);
        header.writeUInt32LE(data.length, 18);
        header.writeUInt32LE(data.length, 22);
        header.writeUInt16LE(nameBytes.length, 26);
        header.writeUInt16LE(0, 28);
        entries.push({ nameBytes, crc, size: data.length, offset });
        await emit(Buffer.concat([header, nameBytes]));
        await emit(data);
    };

    const finish = async () => {
        const start = offset;
        for (const entry of entries) {
            const header = Buffer.alloc(CENTRAL_HEADER_BYTES);
            header.writeUInt32LE(CENTRAL_HEADER, 0);
            header.writeUInt16LE(ZIP_VERSION, 4);
            header.writeUInt16LE(ZIP_VERSION, 6);
            header.writeUInt16LE(UTF8_NAMES, 8);
            header.writeUInt16LE(STORED, 10);
            header.writeUInt16LE(time, 12);
            header.writeUInt16LE(day, 14);
            header.writeUInt32LE(entry.crc, 16);
            header.writeUInt32LE(entry.size, 20);
            header.writeUInt32LE(entry.size, 24);
            header.writeUInt16LE(entry.nameBytes.length, 28);
            header.writeUInt32LE(entry.offset, 42);
            await emit(Buffer.concat([header, entry.nameBytes]));
        }
        const end = Buffer.alloc(END_BYTES);
        end.writeUInt32LE(END_OF_CENTRAL, 0);
        end.writeUInt16LE(entries.length, 8);
        end.writeUInt16LE(entries.length, 10);
        end.writeUInt32LE(offset - start, 12);
        end.writeUInt32LE(start, 16);
        await emit(end);
    };

    return { addFile, finish };
};

/**
 * A file name safe to put inside an archive: no folders, no control characters, never empty.
 * @param {string} name
 * @param {string} fallback
 * @returns {string}
 */
const safeEntryName = (name, fallback) => {
    const cleaned = String(name ?? '')
        .replace(UNSAFE_NAME_CHARACTERS, '_')
        .replace(/^\.+/, '')
        .trim();
    return cleaned.slice(0, MAX_ENTRY_NAME) || fallback;
};

export { createZipWriter, safeEntryName };
