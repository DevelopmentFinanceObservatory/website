import { createHash } from 'node:crypto';

import { isContractExempt } from './contractReplies.ts';

/** A 304 when `init` names the body's ETag. A refusal goes as it is. */
export const etagReply = async (
    init: RequestInit | undefined,
    reply: Response,
): Promise<Response> => {
    if (!(reply instanceof Response) || !reply.ok || isContractExempt(reply)) {
        return reply;
    }

    const body = await reply.text();
    const etag = `"${createHash('sha256').update(body).digest('hex')}"`;

    return new Headers(init?.headers).get('if-none-match') === etag
        ? new Response(null, { status: 304, headers: { etag } })
        : new Response(body, { headers: { ...Object.fromEntries(reply.headers), etag } });
};
