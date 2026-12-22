/**
 * Who may frame the site in draft mode. The Studio's Presentation tool frames
 * the site from the Studio's own address, so draft mode's cookies go with a
 * request from any site. Every answer in draft mode, a page's, an embed's, or
 * a soft navigation's, apart from the image route's, allows a frame of this
 * site and of the Studio that opened the preview, whose origin the preview
 * route keeps in STUDIO_COOKIE (preview.ts), and next.config.ts sends it
 * (`draftFrameHeaders`). An answer outside draft mode sets no frame policy.
 */

import type { NextConfig } from 'next';

type HeaderRule = Awaited<ReturnType<NonNullable<NextConfig['headers']>>>[number];

/** Next's draft mode cookie, which `draftMode().enable()` sets. */
export const DRAFT_COOKIE = '__prerender_bypass';

/** The origin of the Studio that opened the preview. */
export const STUDIO_COOKIE = 'dfo_studio';

/** `value` when it is an http or https origin, else null. */
export const studioOrigin = (value: string | undefined): string | null => {
    const url = URL.parse(value ?? '');

    return url && /^https?:$/.test(url.protocol) && url.origin === value ? value : null;
};

const POLICY = 'Content-Security-Policy';

// Every path but the image route's, whose own policy keeps an SVG opened at
// its address from running a script (imageRoute.ts), and which a page does
// not frame.
const SOURCE = '/:path((?!cms-images(?:/|$)).*)';

/**
 * The rules of next.config.ts's `headers()` that send the frame policy on
 * every answer in draft mode. The second rule names the Studio and, matching
 * after the first, replaces it. Next matches a cookie's value whole, and its
 * pattern takes an origin alone, so the policy holds nothing else.
 */
export const draftFrameHeaders = (): HeaderRule[] => [
    {
        source: SOURCE,
        has: [{ type: 'cookie', key: DRAFT_COOKIE }],
        headers: [{ key: POLICY, value: "frame-ancestors 'self'" }],
    },
    {
        source: SOURCE,
        has: [
            { type: 'cookie', key: DRAFT_COOKIE },
            {
                type: 'cookie',
                key: STUDIO_COOKIE,
                value: '(?<studio>https?://[a-z0-9.-]+(?::[0-9]{1,5})?)',
            },
        ],
        headers: [{ key: POLICY, value: "frame-ancestors 'self' :studio" }],
    },
];
