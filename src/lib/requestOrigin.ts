import 'server-only';

import { headers } from 'next/headers';

import { requestHost } from '@/lib/apiKeys/sameOrigin';

/**
 * The origin the reader asked for: the first X-Forwarded-Proto entry, else
 * http for a local host and https for any other. The API reference's code
 * samples and playground call it, and a docs page's link preview names its
 * card and its URL on it, so a dev link previews from dev.
 */
export const requestOrigin = async (): Promise<string> => {
    const incoming = await headers();
    const host = requestHost(incoming) ?? 'localhost';
    const proto =
        incoming.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
        (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? 'http' : 'https');

    return `${proto}://${host}`;
};
