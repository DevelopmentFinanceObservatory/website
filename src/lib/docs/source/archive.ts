import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';

const gunzipAsync = promisify(gunzip);

/**
 * The publisher writes a PAX tar of regular files with paths relative to the corpus root. Any entry
 * but a file or directory is refused.
 */

const BLOCK = 512;

// The limits are about 20 times a real corpus archive, and stop a corrupt or hostile one before it
// fills memory, which on Cloud Run holds /tmp too.

export const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024;

const MAX_TAR_BYTES = 20 * 1024 * 1024;

const MAX_UNPACKED_BYTES = 20 * 1024 * 1024;

const MAX_FILE_BYTES = 1024 * 1024;

const MAX_ENTRIES = 3000;

export class CorpusArchiveError extends Error {
    override name = 'CorpusArchiveError';
}

const field = (header: Buffer, start: number, length: number): string => {
    const raw = header.subarray(start, start + length);
    const end = raw.indexOf(0);

    return raw.subarray(0, end === -1 ? length : end).toString('utf8');
};

const octal = (header: Buffer, start: number, length: number): number => {
    const digits = field(header, start, length).trim();

    if (!/^[0-7]*$/.test(digits)) {
        // Names the field's offset, since its bytes may be binary and the reason reaches the log.
        throw new CorpusArchiveError(
            `a tar header holds a malformed number in the field at byte ${start}`,
        );
    }

    return digits ? Number.parseInt(digits, 8) : 0;
};

const checksumMatches = (header: Buffer): boolean => {
    let sum = 0;

    for (let index = 0; index < BLOCK; index += 1) {
        // The checksum field counts as eight spaces.
        sum += index >= 148 && index < 156 ? 0x20 : (header[index] ?? 0);
    }

    return sum === octal(header, 148, 8);
};

/** The ustar size field rules the entry's size, so a `size` record is refused. */
const paxPath = (data: Buffer): string | undefined => {
    let found: string | undefined;
    let offset = 0;

    while (offset < data.length) {
        const space = data.indexOf(0x20, offset);
        const length = Number(
            data.subarray(offset, space === -1 ? offset : space).toString('utf8'),
        );

        if (
            space === -1 ||
            !Number.isInteger(length) ||
            length <= space - offset + 1 ||
            offset + length > data.length ||
            data[offset + length - 1] !== 0x0a
        ) {
            throw new CorpusArchiveError('a PAX header holds a malformed record');
        }

        const record = data.subarray(space + 1, offset + length - 1).toString('utf8');
        const equals = record.indexOf('=');
        const key = record.slice(0, equals);

        if (key === 'path') {
            found = record.slice(equals + 1);
        } else if (key === 'size') {
            throw new CorpusArchiveError('a PAX header sets a size');
        }

        offset += length;
    }

    return found;
};

const safeRelative = (name: string): string => {
    // Tested before normalising, which can fold a hostile name into a clean one.
    if (name.includes('\\') || name.includes('\0') || name.endsWith('/')) {
        throw new CorpusArchiveError('the archive holds a path outside the corpus');
    }

    const relative = path.posix.normalize(name.replace(/^\.\//, ''));

    if (
        !relative ||
        relative === '.' ||
        path.posix.isAbsolute(relative) ||
        relative.split('/').includes('..')
    ) {
        throw new CorpusArchiveError('the archive holds a path outside the corpus');
    }

    return relative;
};

const writeFault = (relative: string, error: unknown): CorpusArchiveError =>
    new CorpusArchiveError(`the archive entry ${JSON.stringify(relative)} cannot be written`, {
        cause: error,
    });

/**
 * Returns the paths written, relative to `dir`. Files written before a fault stay, so the caller
 * removes `dir`.
 */
export const unpackCorpusArchive = async (archive: Uint8Array, dir: string): Promise<string[]> => {
    let tar: Buffer;

    try {
        tar = await gunzipAsync(archive, { maxOutputLength: MAX_TAR_BYTES });
    } catch (error) {
        const tooLarge = error instanceof RangeError;

        throw new CorpusArchiveError(
            tooLarge
                ? `the archive unpacks to more than ${MAX_TAR_BYTES} bytes`
                : 'the archive is not gzip data',
            { cause: error },
        );
    }

    const written: string[] = [];
    const made = new Set<string>();
    let longName: string | undefined;
    let offset = 0;
    let entries = 0;
    let unpacked = 0;
    let ended = false;

    while (offset + BLOCK <= tar.length) {
        const header = tar.subarray(offset, offset + BLOCK);

        if (header.every((byte) => byte === 0)) {
            ended = true;
            break;
        }

        entries += 1;

        if (entries > MAX_ENTRIES) {
            throw new CorpusArchiveError(`the archive holds more than ${MAX_ENTRIES} entries`);
        }

        if (!checksumMatches(header)) {
            throw new CorpusArchiveError(`a tar header at byte ${offset} fails its checksum`);
        }

        const size = octal(header, 124, 12);
        const type = String.fromCharCode(header[156] ?? 0);
        const body = tar.subarray(offset + BLOCK, offset + BLOCK + size);

        if (body.length < size) {
            throw new CorpusArchiveError('the archive ends inside a file');
        }

        offset += BLOCK + Math.ceil(size / BLOCK) * BLOCK;

        if (type === 'x') {
            longName = paxPath(body) ?? longName;
            continue;
        }

        if (type === 'g') {
            continue;
        }

        if (type === 'L') {
            longName = body.toString('utf8').replace(/\0+$/, '');
            continue;
        }

        const prefix = field(header, 345, 155);
        const name = longName ?? (prefix ? `${prefix}/` : '') + field(header, 0, 100);

        longName = undefined;

        if (type === '5') {
            continue;
        }

        if (type !== '0' && type !== '\0') {
            throw new CorpusArchiveError(
                `the archive entry ${JSON.stringify(name.slice(0, 200))} is not a regular file`,
            );
        }

        if (size > MAX_FILE_BYTES) {
            throw new CorpusArchiveError(`an archive file is larger than ${MAX_FILE_BYTES} bytes`);
        }

        unpacked += size;

        if (unpacked > MAX_UNPACKED_BYTES) {
            throw new CorpusArchiveError(`the archive holds more than ${MAX_UNPACKED_BYTES} bytes`);
        }

        const relative = safeRelative(name);
        const target = path.join(dir, relative);
        const parent = path.dirname(target);

        try {
            if (!made.has(parent)) {
                await mkdir(parent, { recursive: true });
                made.add(parent);
            }

            // `wx`: an archive naming one file twice is refused.
            await writeFile(target, body, { flag: 'wx' });
        } catch (error) {
            throw writeFault(relative, error);
        }

        written.push(relative);
    }

    if (!ended) {
        throw new CorpusArchiveError('the archive has no end-of-archive marker');
    }

    if (longName !== undefined) {
        throw new CorpusArchiveError('the archive ends after a name record with no entry');
    }

    // The writer pads the end with zero blocks. Anything else after the marker is content no reader
    // would extract.
    if (tar.subarray(offset).some((byte) => byte !== 0)) {
        throw new CorpusArchiveError('the archive holds data after its end marker');
    }

    return written;
};
