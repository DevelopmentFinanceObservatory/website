import { NextResponse } from 'next/server';

/**
 * Same-origin, so ad blockers do not block the browser's reports. The plugin's rewrite would
 * forward the request headers too, and behind Basic auth the browser's `Authorization` header makes
 * Sentry answer 400.
 */
const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
const target = (() => {
    if (!DSN) {
        return null;
    }

    const url = new URL(DSN);

    return {
        host: url.host,
        projectId: url.pathname.replace(/^\//, ''),
        endpoint: `https://${url.host}/api/${url.pathname.replace(/^\//, '')}/envelope/`,
    };
})();

export const POST = async (request: Request) => {
    if (!target) {
        return new NextResponse(null, { status: 404 });
    }

    const body = await request.text();
    let header: { dsn?: string };

    try {
        header = JSON.parse(body.slice(0, body.indexOf('\n'))) as { dsn?: string };
    } catch {
        return new NextResponse(null, { status: 400 });
    }

    const dsn = header.dsn ? new URL(header.dsn) : null;

    if (!dsn || dsn.host !== target.host || dsn.pathname.replace(/^\//, '') !== target.projectId) {
        return new NextResponse(null, { status: 400 });
    }

    const upstream = await fetch(target.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-sentry-envelope' },
        body,
    }).catch(() => null);

    return new NextResponse(null, { status: upstream?.status ?? 502 });
};
