import 'server-only';

import { headers } from 'next/headers';

import { requestHost } from '@/lib/apiKeys/sameOrigin';

export const requestOrigin = async (): Promise<string> => {
    const incoming = await headers();
    const host = requestHost(incoming) ?? 'localhost';
    const proto =
        incoming.get('x-forwarded-proto')?.split(',')[0]?.trim() ||
        (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? 'http' : 'https');

    return `${proto}://${host}`;
};
