import { cdnImageUrl } from '@/lib/cms/content';
import { cmsConfig } from '@/lib/cms/setting';

// An image of the site's Sanity project, fetched from Sanity's CDN and served
// from the site's own address, so a page makes no request to a third party.
// It serves the project and dataset the site reads, and an image only as the
// readers in src/lib/cms/content.ts ask for one (`cdnImageUrl`). With the CMS
// off there is none to serve.

// A file name holds its image's hash, and its query the part and the width,
// so an address always answers with the same bytes.
const IMMUTABLE = 'public, max-age=31536000, immutable';

// An SVG opened at its own address runs no script and loads nothing.
const SANDBOX = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

// How long Sanity's CDN has to start its answer. The body then streams as it
// comes, bounded by the request's own timeout.
const ANSWER_TIMEOUT_MS = 10_000;

const refuse = (status: number, body: string) =>
    new Response(body, { status, headers: { 'Cache-Control': 'no-store' } });

export const GET = async (request: Request, { params }: { params: Promise<{ file: string }> }) => {
    const sanity = cmsConfig();
    const address = sanity && cdnImageUrl((await params).file, new URL(request.url).search, sanity);

    if (!address) {
        return refuse(404, 'Not found');
    }

    const late = new AbortController();
    const timer = setTimeout(() => late.abort(), ANSWER_TIMEOUT_MS);
    let answer: Response;

    try {
        answer = await fetch(address, { cache: 'no-store', signal: late.signal });
    } catch {
        return refuse(502, 'Bad gateway');
    } finally {
        clearTimeout(timer);
    }

    const type = answer.headers.get('content-type') ?? '';

    if (!answer.ok || !type.startsWith('image/')) {
        await answer.body?.cancel();

        return answer.status === 404 ? refuse(404, 'Not found') : refuse(502, 'Bad gateway');
    }

    // fetch decodes a compressed answer, so its Content-Length is left out.
    return new Response(answer.body, {
        headers: {
            'Content-Type': type,
            'Cache-Control': IMMUTABLE,
            'Content-Security-Policy': SANDBOX,
            'X-Content-Type-Options': 'nosniff',
        },
    });
};
