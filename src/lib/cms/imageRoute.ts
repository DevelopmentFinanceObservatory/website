/**
 * GET /cms-images/<file> (src/app/cms-images/[file]/route.ts): an image of
 * the site's Sanity project, fetched from Sanity's CDN and served from the
 * site's own address, so a page makes no request to a third party. It serves
 * the project and dataset the site reads, at an address a copy this process
 * held shows, or in draft mode at any the readers would write
 * (`cdnImageUrl`), so a visitor cannot have the CDN cut an image of their
 * own. With the CMS off there is none to serve.
 */

import 'server-only';

import { cdnImageUrl, IMAGE_PATH } from './content.ts';
import type { CmsConfig } from './setting.ts';

export type ImageDeps = {
    /** The project and dataset the site reads, or null with the CMS off. */
    sanity: () => CmsConfig | null;
    /** Whether a copy this process held shows the image at `src`, a path
     *  under IMAGE_PATH with its query (`isHeldImage` in loader.ts). */
    held: (src: string) => boolean;
    /** Whether the request is in draft mode, which shows the drafts' images. */
    previewing: () => Promise<boolean>;
};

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

export const createImageHandler =
    (deps: ImageDeps) =>
    async (request: Request, file: string): Promise<Response> => {
        const sanity = deps.sanity();
        const search = new URL(request.url).search;
        const address = sanity && cdnImageUrl(file, search, sanity);

        // Next hands the route each comma of the query as %2C (cdnImageUrl).
        if (
            !address ||
            !(
                deps.held(`${IMAGE_PATH}/${file}${search.replaceAll('%2C', ',')}`) ||
                (await deps.previewing())
            )
        ) {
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
