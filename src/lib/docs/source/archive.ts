import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

/**
 * Unpacks a published corpus archive (`corpus.tar.gz`, docs corpus contract
 * "Published versions") into a directory. The publisher writes a PAX tar of
 * regular files with paths relative to the corpus root, so this reads ustar
 * headers, PAX and GNU long-name records, and directories, and refuses any
 * other entry: a link or device in the archive is a fault, never content.
 */

const BLOCK = 512;

// A corpus archive is a few hundred kilobytes; this bounds a corrupt or
// hostile one before it fills memory.
const MAX_UNPACKED_BYTES = 256 * 1024 * 1024;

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
        throw new CorpusArchiveError(`a tar header holds a malformed number: ${digits}`);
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

/** The `path` of a PAX extended header (`<length> <key>=<value>\n` records). */
const paxPath = (data: Buffer): string | undefined => {
    let found: string | undefined;
    let offset = 0;

    while (offset < data.length) {
        const space = data.indexOf(0x20, offset);
        const length = Number(data.subarray(offset, space).toString('utf8'));

        if (space === -1 || !Number.isInteger(length) || length <= space - offset) {
            throw new CorpusArchiveError('a PAX header holds a malformed record');
        }

        const record = data.subarray(space + 1, offset + length - 1).toString('utf8');
        const equals = record.indexOf('=');

        if (record.slice(0, equals) === 'path') {
            found = record.slice(equals + 1);
        }

        offset += length;
    }

    return found;
};

/** `name` as a path below the corpus root, or an error when it leaves it. */
const safeRelative = (name: string): string => {
    const relative = path.posix.normalize(name.replace(/^\.\//, ''));

    if (
        !relative ||
        relative === '.' ||
        path.posix.isAbsolute(relative) ||
        relative.split('/').includes('..') ||
        relative.includes('\\') ||
        relative.includes('\0')
    ) {
        throw new CorpusArchiveError(`the archive holds a path outside the corpus: ${name}`);
    }

    return relative;
};

/**
 * Writes every file in the gzip tar `archive` below `dir` and returns their
 * paths relative to it. Throws a CorpusArchiveError when the archive is not a
 * complete gzip tar of regular files below its root; files written before the
 * fault stay, so the caller removes `dir`.
 */
export const unpackCorpusArchive = (archive: Uint8Array, dir: string): string[] => {
    let tar: Buffer;

    try {
        tar = gunzipSync(archive, { maxOutputLength: MAX_UNPACKED_BYTES });
    } catch (error) {
        throw new CorpusArchiveError('the archive is not gzip data', { cause: error });
    }

    const written: string[] = [];
    let longName: string | undefined;
    let offset = 0;
    let ended = false;

    while (offset + BLOCK <= tar.length) {
        const header = tar.subarray(offset, offset + BLOCK);

        if (header.every((byte) => byte === 0)) {
            ended = true;
            break;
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
            throw new CorpusArchiveError(`the archive entry ${name} is not a regular file`);
        }

        const relative = safeRelative(name);
        const target = path.join(dir, relative);

        mkdirSync(path.dirname(target), { recursive: true });
        // `wx`: an archive naming one file twice is refused.
        writeFileSync(target, body, { flag: 'wx' });
        written.push(relative);
    }

    if (!ended) {
        throw new CorpusArchiveError('the archive has no end-of-archive marker');
    }

    return written;
};
