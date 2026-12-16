import 'server-only';

import type { NextRequest } from 'next/server';

import { versionsEnabled } from '@/lib/search/versionsSetting';
import { searchApiBase } from '@/lib/searchApi';

import { forward } from './forward';
import { CONDITIONAL_CORS_HEADERS, type HeaderPass } from './headers';
import { v2DotSegmentProblem, v2NotFoundProblem, v2ProblemOf } from './problem';
import type { Surface } from './rateLimit';
import { forwardablePath } from './surfaces';

/**
 * The `/v2/*` gateway: dfo-apis's `/v2` routes mirrored 1:1 under the site's
 * own `/v2/*` (src/app/v2), while V2_VERSIONS_ENABLED is on
 * (src/lib/search/versionsSetting). The API names its own paths as `/v2/...`
 * (a job's `Location`, a version's `href`, a file's `href`), so each opens on
 * the site as the API wrote it. Off, every `/v2/*` path answers the 404
 * problem document of an unknown path and nothing is forwarded.
 *
 * Each call goes through forward() as an /api/v1 call does: the same key
 * check, allowances, caller naming and caching rule (src/lib/proxy/forward).
 * The datasets and jobs routes count on the `datasets` allowance and every
 * other `/v2` route on `api`. Beyond the default headers, a call carries
 * CONDITIONAL_CORS_HEADERS each way (src/lib/proxy/headers), since dfo-apis
 * answers CORS on `/v2` itself, and the Origin it reads also decides a `/v2`
 * POST: one off dfo-apis's first-party list is refused 403
 * (src/dfo_apis/v2/checks.py in dfo-apis), so a cross-origin `/v2` POST stays
 * refused. It also carries up `Prefer` (the wait a version request or job
 * read takes) and `Content-Encoding`, which that POST check refuses with a
 * 400 unless it is `identity`, and back `Preference-Applied`,
 * `Content-Location`, `Link` and `Cache-Tag`, the version a dataset or
 * version read names, by which the edge purges a withdrawn version.
 * dfo-apis's own X-RateLimit-* stay behind: the gateway's count is the one
 * the caller is held to. A file's 302 to signed storage goes back as dfo-apis
 * sent it, `no-store`, so the browser fetches the bytes itself.
 * `POST /v2/search/resolve` with `Accept: text/event-stream` answers an
 * event stream, which forward() relays unread, each event as dfo-apis sends
 * it.
 *
 * Every answer the gateway makes itself, a refusal, a spent allowance or an
 * unreachable API, is a problem in the v2 contract's shape (v2ProblemOf in
 * ./problem), the shape dfo-apis's own `/v2` problems take, so a client reads
 * every `/v2` problem by its `code` and `action` alike.
 *
 * dfo-apis counts a relayed caller in the tier the site vouches for. A call
 * from a signed-in browser, one with no valid API key and the site's session
 * cookie, names the user's account in x-dfo-caller, as a keyed call names its
 * key's account (`sessionUser` in ./forward), so dfo-apis counts it on the
 * signed-in tier and never in the anonymous pool of its address.
 *
 * dfo-apis keys an anonymous `/v2` caller's IPv6 address by its /56
 * (V2_IPV6_BLOCK). The x-dfo-caller digest every `/v2` call carries folds the
 * address to the same block, so a client counts alike whether it calls
 * dfo-apis directly or through the site. /api/v1 calls fold by /64.
 */
export const V2_HEADERS: HeaderPass = {
    request: [...CONDITIONAL_CORS_HEADERS.request, 'prefer', 'content-encoding'],
    response: [
        ...CONDITIONAL_CORS_HEADERS.response,
        'preference-applied',
        'content-location',
        'link',
        'cache-tag',
    ],
};

/** The IPv6 block, in bits, dfo-apis keys an anonymous `/v2` caller by. */
export const V2_IPV6_BLOCK = 56;

const DATASETS_GROUPS = new Set(['datasets', 'jobs']);

/** The allowance a `/v2` path counts on, by its first segment. */
export const v2Surface = (segments: readonly string[]): Surface =>
    DATASETS_GROUPS.has(segments[0] ?? '') ? 'datasets' : 'api';

/** The signed-in user's id of a call carrying `headers`, null for a guest. */
const readSessionUser = async (headers: Headers): Promise<string | null> => {
    const { auth } = await import('@/lib/auth/auth');

    return (await auth.api.getSession({ headers }))?.user.id ?? null;
};

/** What the gateway reads beyond the call. A test swaps a field for a fake. */
export const gatewayDeps = {
    sessionUser: readSessionUser,
};

/** Forwards `req`, whose path below `/v2` is `segments`, to dfo-apis's `/v2`. */
export const forwardV2 = (req: NextRequest, segments: readonly string[]): Promise<Response> => {
    if (!versionsEnabled()) {
        return v2NotFoundProblem(req.nextUrl.pathname);
    }

    const rest = forwardablePath(segments);

    if (rest === undefined) {
        return v2DotSegmentProblem();
    }

    return forward(req, {
        surface: v2Surface(segments),
        target: `${searchApiBase()}/v2${rest}${req.nextUrl.search}`,
        pass: V2_HEADERS,
        callerIpv6Prefix: V2_IPV6_BLOCK,
        unreachable: 'The API is unreachable.',
        // A call with no cookie is a guest, and reads no session.
        sessionUser: req.headers.has('cookie')
            ? () => gatewayDeps.sessionUser(req.headers)
            : undefined,
        ownAnswer: v2ProblemOf,
    });
};
