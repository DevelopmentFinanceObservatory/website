import { embedHostScript } from '@/lib/studio/embedScript';

// Pasted code keeps this address for years, so the script and the messages it handles change only
// by addition. An hour of cache, then a background revalidation, gets a fix out within a day.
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
