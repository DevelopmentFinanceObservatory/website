import { problem } from '@/lib/proxy/problem';

export const requestHost = (headers: Headers): string | null =>
    headers.get('x-forwarded-host')?.split(',')[0]?.trim() || headers.get('host');

/**
 * A browser sets `Origin` on every cross-site POST and DELETE and a page cannot forge it, so a
 * missing, opaque (`null`) or foreign origin is refused. Next.js checks this for a server action,
 * but not for a route handler.
 */
export const isSameOrigin = (headers: Headers): boolean => {
    const origin = headers.get('origin');
    const host = requestHost(headers);

    if (!origin || !host || !URL.canParse(origin)) {
        return false;
    }

    return new URL(origin).host === host;
};

export const refuseCrossOrigin = (request: Request): Response | null =>
    isSameOrigin(request.headers)
        ? null
        : problem({
              status: 403,
              code: 'cross_origin',
              detail: 'This request must come from a page of this site.',
              retryable: false,
              headers: { 'Cache-Control': 'no-store' },
          });
