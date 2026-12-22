/**
 * GET /api/cms/preview (src/app/api/cms/preview/route.ts): draft mode for the
 * browser the Studio's Presentation tool opens the site in (docs/design/cms.md,
 * decision 10). The tool writes a secret into the dataset that lasts an hour
 * and passes it here with the page to open. The handler asks Sanity for the
 * secret with the Viewer token, turns on draft mode, keeps the perspective the
 * Studio shows (published, drafts, or a release) for `loadDraft` and the
 * Studio's origin for the frame policy (framing.ts), and redirects to the
 * page. It answers 404 without a client (no
 * SANITY_READ_TOKEN), 429 to a caller over its allowance, since each check is
 * a request to Sanity, which the site otherwise makes once a minute, 401 for
 * a secret Sanity does not hold, and 503 while Sanity does not answer.
 */

import 'server-only';

import type { SanityClient } from '@sanity/client';
import { validatePreviewUrl } from '@sanity/preview-url-secret';
import { perspectiveCookieName } from '@sanity/preview-url-secret/constants';
import { cookies, draftMode } from 'next/headers.js';

import { rateLimitedProblem } from '../proxy/problem.ts';
import { rateHeaders, type RateVerdict } from '../proxy/rateHeaders.ts';
import { sitePath } from './draft.ts';
import { STUDIO_COOKIE, studioOrigin } from './framing.ts';

export type PreviewDeps = {
    /** The Viewer token's client (`draftClient`), or null without one. */
    client: () => SanityClient | null;
    /** Count one call from the request's caller and give the verdict. */
    hit: (request: Request) => Promise<RateVerdict>;
};

type PreviewCookie = {
    name: string;
    value: string | null;
    path: string;
    sameSite: 'lax' | 'none';
    secure: boolean;
    httpOnly?: boolean;
};

/**
 * The cookies the preview route sets beside draft mode's own, from Sanity's
 * check of the link: the perspective for `loadDraft` and the Studio's origin
 * for the frame policy (framing.ts), which a null value deletes. They take
 * draft mode's own attributes, which the Studio's frame on another site needs
 * outside development.
 */
export const previewCookies = (
    checked: Pick<
        Awaited<ReturnType<typeof validatePreviewUrl>>,
        'studioPreviewPerspective' | 'studioOrigin'
    >,
    development: boolean,
): PreviewCookie[] => {
    const attributes = {
        path: '/',
        sameSite: development ? 'lax' : 'none',
        secure: !development,
    } satisfies Omit<PreviewCookie, 'name' | 'value'>;

    return [
        {
            name: perspectiveCookieName,
            value: checked.studioPreviewPerspective ?? 'drafts',
            ...attributes,
        },
        {
            name: STUDIO_COOKIE,
            value: studioOrigin(checked.studioOrigin),
            ...attributes,
            httpOnly: true,
        },
    ];
};

export const createPreviewHandler =
    (deps: PreviewDeps) =>
    async (request: Request): Promise<Response> => {
        const client = deps.client();

        if (!client) {
            return new Response(null, { status: 404 });
        }

        const verdict = await deps.hit(request);

        if (!verdict.allowed) {
            return rateLimitedProblem(verdict, rateHeaders(verdict));
        }

        let checked: Awaited<ReturnType<typeof validatePreviewUrl>>;

        try {
            checked = await validatePreviewUrl(client, request.url);
        } catch (error) {
            console.warn(
                JSON.stringify({
                    severity: 'WARNING',
                    message: 'cms_preview_check_failed',
                    reason: error instanceof Error ? error.message : String(error),
                }),
            );

            return new Response('Sanity did not answer. Try again.', { status: 503 });
        }

        if (!checked.isValid) {
            return new Response('The preview link is not valid. Open the page from the Studio.', {
                status: 401,
            });
        }

        (await draftMode()).enable();

        const jar = await cookies();

        for (const { name, value, ...options } of previewCookies(
            checked,
            process.env.NODE_ENV === 'development',
        )) {
            if (value === null) {
                jar.delete(name);
            } else {
                jar.set(name, value, options);
            }
        }

        return new Response(null, {
            status: 307,
            headers: { Location: sitePath(checked.redirectTo) },
        });
    };
