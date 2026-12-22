import { streamFile, type BucketObject } from '@/lib/docs/source/bucket';
import { docsRoute, logDocsRead } from '@/lib/docs/llms/log';
import { docsFiles } from '@/lib/docs/source/source';

// A file of the served corpus version at its path under /docs, such as a
// skill's zip: a beforeFiles rewrite in next.config.ts maps /docs/<path>.zip
// here. With DOCS_BUCKET set it streams from the live version's `files/` in
// the bucket; with DOCS_CORPUS_DIR, from the corpus directory. Dynamic so
// each read follows the pointer and reaches the request log.
export const dynamic = 'force-dynamic';

const CONTENT_TYPES: Record<string, string> = { '.zip': 'application/zip' };

// The object under a version is immutable, but the URL follows the pointer,
// so caches keep it no longer than the pointer's check interval.
const CACHE_CONTROL = 'public, max-age=60';

// The corpus's `files/` holds skill zips (`skills/<name>.zip`) and the
// publisher serves nothing else from it, so a request names path segments of
// plain characters ending in a `.zip` file. Anything else is a 404.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,200}$/;

const isServedPath = (segments: string[]): boolean =>
    segments.length > 0 &&
    segments.every((segment) => SEGMENT.test(segment)) &&
    segments[segments.length - 1]?.endsWith('.zip') === true;

const readFile = async (name: string): Promise<BucketObject | null> => {
    const source = await docsFiles();

    return 'dir' in source
        ? streamFile(source.dir, name)
        : source.bucket.stream(`${source.prefix}${name}`);
};

export const GET = docsRoute(
    async (request: Request, { params }: { params: Promise<{ path: string[] }> }) => {
        const segments = (await params).path;
        const name = segments.join('/');
        let file: BucketObject | null = null;

        if (isServedPath(segments)) {
            try {
                file = await readFile(name);
            } catch (error) {
                // One JSON line, with the name as a field: a name cannot add log
                // entries of its own.
                console.error(
                    JSON.stringify({
                        severity: 'ERROR',
                        message: 'docs_file_read_failed',
                        name,
                        reason: error instanceof Error ? error.message : String(error),
                    }),
                );
                logDocsRead(request, 502);

                return new Response('Bad gateway', { status: 502 });
            }
        }

        logDocsRead(request, file ? 200 : 404);

        if (!file) {
            return new Response('Not found', { status: 404 });
        }

        const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
        const headers = new Headers({
            'Content-Type': CONTENT_TYPES[extension] ?? 'application/octet-stream',
            'Cache-Control': CACHE_CONTROL,
            'X-Content-Type-Options': 'nosniff',
        });

        if (file.size !== undefined) {
            headers.set('Content-Length', String(file.size));
        }

        return new Response(file.body, { headers });
    },
);
