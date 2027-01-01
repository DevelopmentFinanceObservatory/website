import { clientAddress } from '../proxy/caller.ts';

/**
 * Better Auth's default reads X-Forwarded-For and gives up when that has more than one entry, as it
 * does behind Cloud Run's front end, which would put every visitor in one shared bucket.
 */
export const CLIENT_IP_HEADER = 'x-dfo-client-ip';

/**
 * A value the client sent is dropped first. With no usable address the header is left off and
 * Better Auth treats the client as unknown. The request is rebuilt because Next hands route
 * handlers a Request subclass that `new Request(request)` cannot read from.
 */
export const withClientIp = async (
    request: Request,
    hops: number | { problem: string },
): Promise<Request> => {
    const headers = new Headers(request.headers);
    const address =
        typeof hops === 'number'
            ? clientAddress(request.headers.get('x-forwarded-for'), hops)
            : undefined;

    headers.delete(CLIENT_IP_HEADER);

    if (address) {
        headers.set(CLIENT_IP_HEADER, address);
    }

    return new Request(request.url, {
        method: request.method,
        headers,
        body: ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer(),
        signal: request.signal,
    });
};

type Handler = (request: Request) => Promise<Response>;

export const clientIpHandlers = (
    handlers: { GET: Handler; POST: Handler },
    hops: number | { problem: string },
): { GET: Handler; POST: Handler } => ({
    GET: async (request) => handlers.GET(await withClientIp(request, hops)),
    POST: async (request) => handlers.POST(await withClientIp(request, hops)),
});
