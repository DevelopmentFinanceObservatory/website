import { embedHostScript } from '@/lib/studio/embedScript';

// The host script copied embed code loads (lib/studio/embedScript). Pasted
// code keeps this address for years, so it carries no version or hash, and
// the script and the messages it handles change only by addition. An hour of
// browser cache, then a revalidation in the background, gets a fix to host
// pages within a day.
export const dynamic = 'force-static';

const SCRIPT = embedHostScript();

export const GET = () =>
    new Response(SCRIPT, {
        headers: {
            'Content-Type': 'text/javascript; charset=utf-8',
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
    });
