import { streamFile, type BucketObject } from '@/lib/docs/source/bucket';
import { logDocsRead } from '@/lib/docs/llms/log';
import { docsFiles } from '@/lib/docs/source/source';

// A file of the served corpus version at its path under /docs, such as a
// skill's zip: a beforeFiles rewrite in next.config.ts maps /docs/<path>.zip
// here, ahead of public/. With DOCS_BUCKET set it streams from the live
// version's `files/` in the bucket; without it, from public/docs/. Dynamic so
// each read follows the pointer and reaches the request log.
export const dynamic = 'force-dynamic';

const CONTENT_TYPES: Record<string, string> = { '.zip': 'application/zip' };

// The object under a version is immutable, but the URL follows the pointer,
// so caches keep it no longer than the pointer's check interval.
const CACHE_CONTROL = 'public, max-age=60';

const SEGMENT = /^(?!\.\.?$)[^/\\]+$/;

export const GET = async (
    request: Request,
    { params }: { params: Promise<{ path: string[] }> },
) => {
    const segments = (await params).path;
    const name = segments.join('/');
    let file: BucketObject | null = null;

    if (segments.every((segment) => SEGMENT.test(segment))) {
        const source = await docsFiles();

        if ('dir' in source) {
            file = await streamFile(source.dir, name);
        } else {
            file = await source.bucket.stream(`${source.prefix}${name}`);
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
};
