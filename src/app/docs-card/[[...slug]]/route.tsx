import { ImageResponse } from 'next/og';

import SiteOpenGraphImage from '@/app/opengraph-image';
import { cardFonts } from '@/lib/cardFonts';
import { docsCard } from '@/lib/docs/card';
import { REVALIDATE_SECONDS } from '@/lib/share/readBudgets';
import { CARD_SIZE, SITE_ORIGIN } from '@/lib/site';

// The corpus is the version the docs pointer names at request time.
export const dynamic = 'force-dynamic';

// ImageResponse defaults to a one-year immutable cache, but a page's card
// changes with the corpus. The `?v=` version in the og:image URL gives a new
// corpus a new URL, and this header bounds what a cache keeps for a URL
// fetched without it.
const CACHE_CONTROL = `public, max-age=${REVALIDATE_SECONDS}, must-revalidate`;

/**
 * A docs page's link-preview card at /docs-card/<page path>: its section,
 * title and byline or description over the DFO mark, on the site's ground,
 * centred inside the 630px square Slack crops a thumbnail to. A path the
 * corpus lacks or redirects, and every path while the corpus is unavailable,
 * get the site's card, so the answer is always an image.
 */
export const GET = async (
    _request: Request,
    { params }: { params: Promise<{ slug?: string[] }> },
): Promise<Response> => {
    const card = await docsCard((await params).slug ?? []);

    if (!card) {
        const fallback = await SiteOpenGraphImage();

        // Uncached, so a card that falls back during a corpus outage is drawn
        // again on the next fetch of the same versioned URL.
        fallback.headers.set('Cache-Control', 'no-store');

        return fallback;
    }

    return new ImageResponse(
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                width: '100%',
                height: '100%',
                backgroundColor: '#f6f6e8',
                color: '#484842',
                fontFamily: 'Outfit',
                textAlign: 'center',
            }}
        >
            <div
                style={{
                    display: 'flex',
                    fontSize: 24,
                    fontWeight: 500,
                    letterSpacing: 2,
                    textTransform: 'uppercase',
                    color: '#5e5e52',
                }}
            >
                {card.kicker}
            </div>
            <div
                style={{
                    display: 'flex',
                    marginTop: 28,
                    // The title runs wider than the centre square: Slack's
                    // square thumbnail is too small to read text in, and the
                    // full card shows everywhere else. At 76px a title of up
                    // to 30 characters sits on one line.
                    width: 1040,
                    justifyContent: 'center',
                    textWrap: 'balance',
                    fontSize: card.title.length <= 30 ? 76 : card.title.length <= 48 ? 60 : 48,
                    fontWeight: 500,
                    lineHeight: 1.1,
                    letterSpacing: -1,
                }}
            >
                {card.title}
            </div>
            {card.line && (
                <div
                    style={{
                        display: 'flex',
                        marginTop: 24,
                        width: 560,
                        textWrap: 'balance',
                        justifyContent: 'center',
                        fontSize: 24,
                        lineHeight: 1.3,
                        color: '#5e5e52',
                    }}
                >
                    {card.line}
                </div>
            )}
            {/* public/logo.svg */}
            <svg
                width="145"
                height="55"
                viewBox="0 0 58 22"
                fill="#484842"
                style={{ marginTop: 48 }}
            >
                <path d="M.394 21.395V.413h8.841c6.572 0 11.375 4.125 11.375 10.49 0 6.337-4.803 10.492-11.316 10.492zM9.235 5.422H6.288v10.963h2.947c3.3 0 5.364-1.827 5.364-5.51 0-3.655-2.093-5.453-5.364-5.453" />
                <path d="M20.362 21.395V.413h15.53v4.892h-9.636v3.742h9.195v4.892h-9.195v7.456z" />
                <path d="M46.012 21.807c-6.571 0-11.434-4.685-11.434-10.933C34.578 4.627 39.382 0 45.953 0 52.525 0 57.33 4.627 57.33 10.904c0 6.247-4.804 10.903-11.317 10.903m-.059-5.186c3.301 0 5.364-2.24 5.364-5.747 0-3.477-2.092-5.687-5.364-5.687-3.3 0-5.363 2.21-5.363 5.687 0 3.507 2.063 5.747 5.363 5.747" />
            </svg>
            <div style={{ display: 'flex', marginTop: 16, fontSize: 22, color: '#5e5e52' }}>
                {new URL(SITE_ORIGIN).host}
            </div>
        </div>,
        { ...CARD_SIZE, fonts: await cardFonts(), headers: { 'Cache-Control': CACHE_CONTROL } },
    );
};
