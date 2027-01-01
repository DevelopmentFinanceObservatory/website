import { streamFile, type BucketObject } from '@/lib/docs/source/bucket';
import { docsRoute, logDocsRead } from '@/lib/docs/llms/log';
import { docsFiles } from '@/lib/docs/source/source';

// A beforeFiles rewrite maps /docs/<path>.zip here. Dynamic so each read follows the pointer and
// reaches the request log.
export const dynamic = 'force-dynamic';

const CONTENT_TYPES: Record<string, string> = { '.zip': 'application/zip' };

// The URL follows the pointer, so caches keep it no longer than its check interval.
const CACHE_CONTROL = 'public, max-age=60';

// The publisher serves only skill zips (`skills/<name>.zip`) from `files/`.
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
                // One JSON line, with the name as a field, so a name cannot add log entries.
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
