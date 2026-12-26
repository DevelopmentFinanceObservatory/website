import { datasetReadAllowOrigin, datasetReadPreflight } from './datasetReads.ts';
import { PUBLIC_GRAPH_PATHS } from './headers.ts';
import { legacyRoute } from './legacyRoutes.ts';
import { notFoundProblem, problem } from './problem.ts';

type LegacyRequest = {
    method: string;
    headers: Headers;
    nextUrl: { pathname: string; search: string };
};

const enabledGroups = (setting: string): ReadonlySet<string> => {
    try {
        const value: unknown = JSON.parse(setting);

        return new Set(
            Array.isArray(value) ? value.filter((group) => typeof group === 'string') : [],
        );
    } catch {
        return new Set();
    }
};

export const legacyDatasetsRetired = (): boolean => {
    const setting = process.env.V1_ROUTE_RETIREMENTS;

    return Boolean(setting && enabledGroups(setting).has('datasets'));
};

const keepGraphPath = (path: string): boolean => {
    const rest = path.replace(/^\/api\/(?:v1\/)?graph\//, '');

    if (/^schema\/node\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(rest)) return true;

    return /^schema(?:\/(?:terms(?:\/un_system)?|usage(?:\/(?:base|un_system))?|check|search))?$/.test(
        rest,
    );
};

export function retiredRoute(req: LegacyRequest): Response | null {
    const setting = process.env.V1_ROUTE_RETIREMENTS;

    if (!setting) return null;

    const retired = enabledGroups(setting);

    if (retired.size === 0) return null;

    const { pathname, search } = req.nextUrl;
    const asked = req.headers.get('access-control-request-method');
    const preflight =
        req.method === 'OPTIONS' &&
        req.headers.has('origin') &&
        (asked === 'GET' || asked === 'HEAD');
    const method = preflight ? asked : req.method;
    const target = legacyRoute(method, pathname);

    if (target === null) {
        return req.method !== 'OPTIONS' &&
            retired.has('graph') &&
            /^\/api\/(?:v1\/)?graph(?:\/|$)/.test(pathname) &&
            !keepGraphPath(pathname)
            ? notFoundProblem(pathname)
            : null;
    }

    const { row, captures } = target;

    if (!retired.has(row.group)) return null;

    const reads = method === 'GET' || method === 'HEAD';
    const graphPath = pathname.replace(/^\/api\/(?:v1\/)?graph/, '');
    const datasetRead = reads && row.group === 'datasets';
    const graphRead = reads && row.group === 'graph' && PUBLIC_GRAPH_PATHS.has(graphPath);
    const origin = datasetRead ? datasetReadAllowOrigin(req.headers) : graphRead ? '*' : undefined;
    const headers: Record<string, string> = { 'Cache-Control': 'no-store' };

    if (origin !== undefined) {
        headers['Access-Control-Allow-Origin'] = origin;
        headers['Access-Control-Expose-Headers'] = 'Location, Retry-After, X-DFO-Trace-Id';
    }

    if (datasetRead && origin !== '*') headers['Vary'] = 'Origin';

    if (preflight) {
        if (datasetRead && method === 'GET') {
            return (
                datasetReadPreflight(req.headers) ??
                new Response(null, {
                    status: 204,
                    headers: { 'Cache-Control': 'no-store', Vary: 'Origin' },
                })
            );
        }

        if (!datasetRead && !graphRead) return null;

        headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
        headers['Access-Control-Allow-Headers'] =
            'Accept, Content-Type, If-None-Match, X-DFO-Client';

        return new Response(null, { status: 204, headers });
    }

    const next = row.next.map(({ method, href }) => ({
        method,
        href: href.replace(/\{([a-z0-9]+)\}/g, (_template: string, key: string) => {
            const captured = captures.get(key);

            if (captured === undefined) throw new Error('Unbound route recovery parameter');

            return encodeURIComponent(captured);
        }),
    }));
    const destination = next[0];

    if (row.redirect && !search && destination) {
        headers['Location'] = destination.href;
        return new Response(null, { status: 308, headers });
    }

    const refusal = problem({
        status: 410,
        code: 'route_removed',
        detail: row.detail,
        retryable: false,
        headers,
        extra: { action: 'stop', next },
    });

    return req.method === 'HEAD'
        ? new Response(null, { status: 410, headers: refusal.headers })
        : refusal;
}
