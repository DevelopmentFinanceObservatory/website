import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

/**
 * The docs bucket `DOCS_BUCKET` names, read one object at a time. On Cloud
 * Run it holds a bucket name (`dfo-dev-docs-corpus-…`, or `gs://<name>`),
 * read through the Cloud Storage JSON API with the service account's token
 * from the metadata server. A `file://` URL or an absolute path names a
 * directory that stands in for the bucket in local and e2e runs, laid out as
 * the publisher's local bucket writes it (`dfo-docs-publish --bucket <dir>`).
 */

export type DocsBucket = {
    /** Where the bucket is, for log lines. */
    location: string;
    /** The object's bytes, or null when the bucket has no such object. */
    read: (name: string) => Promise<Uint8Array | null>;
    /** The object as a stream with its size, or null when the bucket has no
     *  such object. */
    stream: (name: string) => Promise<BucketObject | null>;
};

export type BucketObject = { body: ReadableStream<Uint8Array>; size: number | undefined };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const METADATA_TOKEN_URL =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

// The archive is the largest object read, a few hundred kilobytes; a skill
// zip is tens of kilobytes. The limit covers a streamed body as well.
const READ_TIMEOUT_MS = 20_000;

// A token is replaced this long before it expires.
const TOKEN_MARGIN_MS = 60_000;

const BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;

const isNotFound = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ENOENT';

const objectPath = (name: string): string => {
    if (path.posix.isAbsolute(name) || name.split('/').includes('..')) {
        throw new Error(`object name ${name} leaves the bucket directory`);
    }

    return name;
};

/** A file below `root` as a stream, or null when there is no such file. */
export const streamFile = async (root: string, name: string): Promise<BucketObject | null> => {
    const file = path.join(root, objectPath(name));

    try {
        const info = await stat(file);

        if (!info.isFile()) {
            return null;
        }

        return {
            body: Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>,
            size: info.size,
        };
    } catch (error) {
        if (isNotFound(error)) {
            return null;
        }

        throw error;
    }
};

const directoryBucket = (location: string, root: string): DocsBucket => ({
    location,
    read: async (name) => {
        try {
            return await readFile(path.join(root, objectPath(name)));
        } catch (error) {
            if (isNotFound(error)) {
                return null;
            }

            throw error;
        }
    },
    stream: (name) => streamFile(root, name),
});

const cloudStorageBucket = (bucket: string, fetchImpl: Fetch): DocsBucket => {
    let token: { value: string; expiresAt: number } | undefined;

    const accessToken = async (): Promise<string> => {
        if (token && token.expiresAt - TOKEN_MARGIN_MS > Date.now()) {
            return token.value;
        }

        const response = await fetchImpl(METADATA_TOKEN_URL, {
            headers: { 'metadata-flavor': 'Google' },
            cache: 'no-store',
            signal: AbortSignal.timeout(5_000),
        });

        if (!response.ok) {
            throw new Error(`the metadata server answered ${response.status} for a token`);
        }

        const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };

        if (typeof body.access_token !== 'string' || typeof body.expires_in !== 'number') {
            throw new Error('the metadata server answered a token without an expiry');
        }

        token = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };

        return token.value;
    };

    const get = async (name: string): Promise<Response | null> => {
        const url = `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`;
        const response = await fetchImpl(url, {
            headers: { authorization: `Bearer ${await accessToken()}` },
            cache: 'no-store',
            signal: AbortSignal.timeout(READ_TIMEOUT_MS),
        });

        if (response.status === 404) {
            return null;
        }

        if (!response.ok) {
            throw new Error(`Cloud Storage answered ${response.status} for ${name}`);
        }

        return response;
    };

    return {
        location: `gs://${bucket}`,
        read: async (name) => {
            const response = await get(name);

            return response && new Uint8Array(await response.arrayBuffer());
        },
        stream: async (name) => {
            const response = await get(name);

            if (!response?.body) {
                return null;
            }

            const length = Number(response.headers.get('content-length'));

            return {
                body: response.body,
                size: Number.isFinite(length) && length > 0 ? length : undefined,
            };
        },
    };
};

/** The bucket at `location`: a `file://` URL or absolute path, `gs://<name>`,
 *  or a bare bucket name. */
export const openDocsBucket = (
    location: string,
    fetchImpl: Fetch = (input, init) => fetch(input, init),
): DocsBucket => {
    if (location.startsWith('file://')) {
        return directoryBucket(location, fileURLToPath(location));
    }

    if (path.isAbsolute(location)) {
        return directoryBucket(location, location);
    }

    const name = location.replace(/^gs:\/\//, '').replace(/\/$/, '');

    if (!BUCKET_NAME.test(name)) {
        throw new Error(
            `DOCS_BUCKET ${location} is not a bucket name, gs://<name>, file:// URL or absolute path`,
        );
    }

    return cloudStorageBucket(name, fetchImpl);
};
