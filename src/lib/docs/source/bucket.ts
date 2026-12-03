import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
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
    /** The object's bytes, or null when the bucket has no such object. Throws
     *  ObjectTooLargeError once the object runs past `maxBytes`; the bytes
     *  beyond the cap are never buffered. */
    read: (name: string, maxBytes: number) => Promise<Uint8Array | null>;
    /** The object as a stream with its size, or null when the bucket has no
     *  such object. */
    stream: (name: string) => Promise<BucketObject | null>;
};

export type BucketObject = { body: ReadableStream<Uint8Array>; size: number | undefined };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

const METADATA_TOKEN_URL =
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';

// The archive is the largest object read, a few hundred kilobytes. A buffered
// read gets this long in all; a streamed one gets it for the response headers.
const READ_TIMEOUT_MS = 20_000;

// A streamed body ends when upstream sends nothing for this long. Waiting on
// a slow client does not count: the clock runs only while a chunk is asked for.
const STREAM_IDLE_MS = 20_000;

// A token is replaced this long before it expires.
const TOKEN_MARGIN_MS = 60_000;

const BUCKET_NAME = /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/;

export class ObjectTooLargeError extends Error {
    override name = 'ObjectTooLargeError';
}

/** The bytes of `body`, counted as they arrive: past `maxBytes` the stream is
 *  cancelled and the rest is never read. */
const readBounded = async (
    body: ReadableStream<Uint8Array>,
    maxBytes: number,
): Promise<Uint8Array> => {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;

    for (;;) {
        const { done, value } = await reader.read();

        if (done) {
            return Buffer.concat(chunks);
        }

        size += value.byteLength;

        if (size > maxBytes) {
            await reader.cancel();

            throw new ObjectTooLargeError(`an object is larger than ${maxBytes} bytes`);
        }

        chunks.push(value);
    }
};

/** `body` as a stream that aborts `controller` when upstream sends nothing
 *  for STREAM_IDLE_MS. */
const withIdleTimeout = (
    body: ReadableStream<Uint8Array>,
    controller: AbortController,
): ReadableStream<Uint8Array> => {
    const reader = body.getReader();

    return new ReadableStream<Uint8Array>({
        pull: async (sink) => {
            const idle = setTimeout(() => controller.abort(), STREAM_IDLE_MS);

            try {
                const { done, value } = await reader.read();

                if (done) {
                    sink.close();
                } else {
                    sink.enqueue(value);
                }
            } catch (error) {
                sink.error(error);
            } finally {
                clearTimeout(idle);
            }
        },
        cancel: (reason) => {
            controller.abort();

            return reader.cancel(reason);
        },
    });
};

const isNotFound = (error: unknown): boolean =>
    error instanceof Error && 'code' in error && error.code === 'ENOENT';

const objectPath = (name: string): string => {
    if (path.posix.isAbsolute(name) || name.split('/').includes('..')) {
        throw new Error(`object name ${JSON.stringify(name)} leaves the bucket directory`);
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
    read: async (name, maxBytes) => {
        const file = await streamFile(root, name);

        if (!file) {
            return null;
        }

        if (file.size !== undefined && file.size > maxBytes) {
            await file.body.cancel();

            throw new ObjectTooLargeError(`an object is larger than ${maxBytes} bytes`);
        }

        return readBounded(file.body, maxBytes);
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

    /** The response for `name`, or null when there is no such object.
     *  `controller` aborts the request, and its body once the headers are in. */
    const get = async (name: string, controller: AbortController): Promise<Response | null> => {
        const url = `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`;
        const response = await fetchImpl(url, {
            headers: { authorization: `Bearer ${await accessToken()}` },
            cache: 'no-store',
            signal: controller.signal,
        });

        if (response.status === 404) {
            return null;
        }

        if (!response.ok) {
            // The name goes in as a JSON string, so a line feed in it cannot
            // start a second log line.
            throw new Error(
                `Cloud Storage answered ${response.status} for ${JSON.stringify(name)}`,
            );
        }

        return response;
    };

    return {
        location: `gs://${bucket}`,
        read: async (name, maxBytes) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);

            try {
                const response = await get(name, controller);

                if (!response?.body) {
                    return null;
                }

                const length = Number(response.headers.get('content-length'));

                if (length > maxBytes) {
                    await response.body.cancel();

                    throw new ObjectTooLargeError(`an object is larger than ${maxBytes} bytes`);
                }

                return await readBounded(response.body, maxBytes);
            } finally {
                clearTimeout(timer);
            }
        },
        stream: async (name) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
            let response: Response | null;

            try {
                response = await get(name, controller);
            } finally {
                clearTimeout(timer);
            }

            if (!response?.body) {
                return null;
            }

            const length = Number(response.headers.get('content-length'));

            return {
                body: withIdleTimeout(response.body, controller),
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
