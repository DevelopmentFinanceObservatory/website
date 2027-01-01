import { libraryEnabled } from '@/lib/library/enabled';

// Public: a page prerendered at build time cannot read the running server's environment, so its
// footer asks here.

export const dynamic = 'force-dynamic';

export const GET = () =>
    Response.json(
        { enabled: libraryEnabled() },
        { headers: { 'Cache-Control': 'public, max-age=300' } },
    );
