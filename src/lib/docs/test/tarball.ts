import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

/**
 * A gzip ustar archive for tests, in the shape the docs publisher writes
 * (`corpus.tar.gz`): one header per entry, the data padded to 512 bytes, two
 * zero blocks at the end. `type` is the ustar type flag, `0` for a file.
 */

export type TarEntry = { name: string; data?: string | Uint8Array; type?: string };

const BLOCK = 512;

const header = ({ name, size, type }: { name: string; size: number; type: string }): Buffer => {
    const block = Buffer.alloc(BLOCK);
    const put = (text: string, offset: number) => block.write(text, offset, 'utf8');

    put(name, 0);
    put('0000644\0', 100);
    put('0000000\0', 108);
    put('0000000\0', 116);
    put(`${size.toString(8).padStart(11, '0')}\0`, 124);
    put('00000000000\0', 136);
    put(type, 156);
    put('ustar\0', 257);
    put('00', 263);
    block.fill(0x20, 148, 156);

    const sum = block.reduce((total, byte) => total + byte, 0);

    put(`${sum.toString(8).padStart(6, '0')}\0 `, 148);

    return block;
};

export const tarGz = (entries: TarEntry[]): Buffer => {
    const parts: Buffer[] = [];

    for (const { name, data = '', type = '0' } of entries) {
        const bytes = Buffer.from(data);

        parts.push(header({ name, size: bytes.length, type }), bytes);
        parts.push(Buffer.alloc((BLOCK - (bytes.length % BLOCK)) % BLOCK));
    }

    parts.push(Buffer.alloc(BLOCK * 2));

    return gzipSync(Buffer.concat(parts));
};

/** Every file below `dir` as an entry, with its path relative to `dir`. */
export const dirEntries = (dir: string): TarEntry[] =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((name) => statSync(path.join(dir, name)).isFile())
        .sort()
        .map((name) => ({
            name: name.split(path.sep).join('/'),
            data: readFileSync(path.join(dir, name)),
        }));
