import 'server-only';

import type { NextRequest } from 'next/server';

import { apisCall } from '@/lib/apis/call';
import { apisFetch, apisFirstPartyFetch, ApisProofError, ApisRedirectError } from '@/lib/apisAuth';
import { asRecord } from '@/lib/asRecord';
import { keyDb } from '@/lib/db';

import { hasValidTag, tagSecrets } from '@/lib/auth/keyTag';

import { setAccount } from './account';
import {
    decideAccess,
    honorsKeys as surfaceHonorsKeys,
    identifyCaller,
    limitHeaders as limitHeadersOf,
    LIMIT_TIER_HEADER,
    type Access,
    type AccessDeps,
} from './access';
import { API_KEY_HEADER, carriesKey, readApiKey } from './apiKey';
import { failedOperation } from './failedOperation';
import {
    accountCaller,
    type CallerBucket,
    limiterKeyFor,
    setApisCaller,
    setCaller,
    trustedHops,
} from './caller';
import {
    clientResponseHeaders,
    dropEncodedLength,
    pick,
    PUBLIC_READ_CORS,
    upstreamRequestHeaders,
    type HeaderPass,
} from './headers';
import { cacheLifetimes, createKeyVerifier } from './keyVerifier';
import { keysEnabled } from './keysSwitch';
import { DOCS_PLAYGROUND_SOURCE, isDocsPlaygroundCall, SOURCE_HEADER } from './playground';
import { problem, unreachableProblem, unreadRefusalProblem, v2Challenge } from './problem';
import {
    admit,
    hit,
    hitDaily,
    hitKey,
    refundDaily,
    ACCOUNT_DAILY_LIMIT,
    ADDRESS_DAILY_LIMITS,
    ANONYMOUS_DAILY_LIMITS,
    BACKSTOP_LIMITS,
    COOKIELESS_LIMITS,
    KEYED_LIMIT,
    LIMITS,
    type Surface,
} from './rateLimit';
import { readVisitor, visitorLimitsOn } from './visitor';

/**
 * The platform proxy: the DFO APIs and the MCP servers mirrored 1:1 under
 * the site's own domain, so one public host serves the browser and outside
 * callers alike (most engine routes ship no CORS headers, and the harness
 * token must not reach a client). An /api/*, /openapi.json or /mcp call, and a
 * /codes call the route forwards, is rate-limited per IP: /mcp and the
 * Datasets API's routes below /api/v1/datasets/ each on their own
 * allowance, the rest on 'api' (src/lib/proxy/rateLimit; the X-RateLimit-*
 * headers and x-dfo-limit-tier go out only on a counted call). While visitor
 * limits are on, an anonymous 'api' or 'datasets' call with the site's
 * visitor token is counted per visitor instead (src/lib/proxy/access). Each
 * anonymous 'api' or 'datasets' call is also counted on a daily allowance,
 * the visitor's or the address's cookieless one, and on its address's daily
 * ceiling (src/lib/proxy/rateLimit's ANONYMOUS_DAILY_LIMITS and
 * ADDRESS_DAILY_LIMITS). A call on the 'api' or 'datasets'
 * surface may carry an API key, as `Authorization: Bearer dfo_…` or `X-API-Key: dfo_…`
 * (src/lib/proxy/apiKey), and is then counted against the key's account at
 * the account's limit on that surface and against the account's daily quota,
 * or refused with a 401 when the key is not valid (src/lib/proxy/access). A
 * Datasets API read the edge cache answers never reaches the proxy, so it is
 * neither counted nor checked. A route whose upstream counts its calls (`upstreamCounts`,
 * the `/v2` gateway) has a key checked and counts nothing here. A CORS preflight (an OPTIONS with Origin and
 * Access-Control-Request-Method) that forward() counts spends the 'preflight'
 * allowance of its address, apart from the call it clears, with no key,
 * visitor or daily count. On /mcp and on the Studio route a key is ignored: the call is anonymous and counted by
 * address. The key is never forwarded, on any route, in any header or scheme.
 * dfo-apis gets no caller Authorization at all. A call is forwarded with its
 * method, query, body, content headers, user-agent, x-dfo-client and every
 * mcp-* header (src/lib/proxy/headers), and the upstream's response streamed back: SSE
 * (search resolve, studio turns, MCP) and file downloads both depend on
 * nothing being buffered here. Every body goes back unencoded, as fetch
 * decoded it. Next drops the Content-Encoding and Content-Length of a route
 * handler's Response and does not compress one, so compression for clients
 * comes from Cloudflare in front of production.
 *
 * An answer to a call that carries an Authorization or X-API-Key header,
 * whatever its value and whatever the status (a 304, 401 or 429 included),
 * goes out `Cache-Control: private, no-store` with its X-RateLimit-*
 * headers, so no browser or shared cache can hand it to a later call that
 * skips the key check and the count. Cloudflare's cache skips such a call by
 * the same test (dfo-infra, infra/stacks/edge/cloudflare_rules.tf). Any other
 * answer keeps the upstream's Cache-Control, or `no-cache` when it sends
 * none, and adds Authorization and X-API-Key to its Vary unless it is
 * `no-store`, so no cache, a browser's private one included, answers a keyed
 * call from a keyless copy (cacheForCaller). One a shared cache may store
 * (sharedCacheable) drops its X-RateLimit-* headers, since every later reader
 * would get them.
 *
 * The first chunk of a body is read before the response goes out, so a body
 * that fails before its first byte is answered with a logged 502 problem
 * document. A body that fails after that reaches the client as the upstream's
 * status with a body that ends in an error. An event stream goes out unread,
 * so a failure there always takes the second form.
 *
 * Upstreams:
 *   /api/v1/search|datasets|graph/*, /api/v1/presentation/components|shares/*
 *                                    → SEARCH_API_BASE (dfo-apis, src/lib/searchApi)
 *   /openapi.json, /codes/{code}     → SEARCH_API_BASE, the same paths; the
 *                                    document is cut to this host's paths
 *                                    (src/lib/proxy/openapi)
 *   /api/v1/studio/turn|interrupt|cancel|composition|state|resume
 *                                    → STUDIO_API_BASE (dfo-ai), STUDIO_TOKEN
 *
 * A call to SEARCH_API_BASE carries the site's ID token on Cloud Run
 * (src/lib/apisAuth matches on the target's origin), and names the caller in
 * x-dfo-caller and its surface in x-dfo-surface beside the
 * x-dfo-caller-principal secret (setApisCaller in src/lib/proxy/caller),
 * matched on the same origin. A call the docs playground built
 * (src/lib/proxy/playground) also carries `x-dfo-source: docs-playground`.
 * The caller is `ip:` and a digest of the address, or `user:` and a digest of
 * the account for a call with a valid key, and for a signed-in browser's call
 * on a route that reads the session (`sessionUser`, the `/v2` gateway). The
 * other upstreams get none of them. A route names the caller to one in
 * x-dfo-caller and x-dfo-account instead.
 *
 * The unversioned /api/search|datasets|graph|studio/* paths rewrite onto the
 * same handlers (next.config.ts), so both addresses answer alike.
 *   /mcp, /mcp/*                   → STUDIO_API_BASE/mcp/ (dfo-ai's combined
 *                                    MCP server), MCP_API_TOKEN, x-dfo-caller
 *   /mcp/presentation/theme-*.css, prefab-<version>/*, fonts/*
 *                                  → STUDIO_API_BASE, no token (forwardAsset)
 *
 * The public MCP URL is `/mcp`. Next redirects `/mcp/` to `/mcp` with a 308,
 * which keeps the method and body, so a client that follows redirects works
 * with either form.
 */
export const STUDIO_API_BASE = process.env.STUDIO_API_BASE ?? 'http://localhost:8080';

// The caller, for the limit: see limiterKeyFor in caller.ts.
const limiterKey = limiterKeyFor(trustedHops(process.env));

export const clientIp = (req: NextRequest): string =>
    limiterKey(req.headers.get('x-forwarded-for'));

// The tag secrets, read per call so a test can set them. Unset, no key is
// accepted: src/instrumentation.ts refuses to start in production without
// them while keys are on, and otherwise every key is a 401.
const keyTagValid = (key: string): boolean => {
    let secrets: string[];

    try {
        secrets = tagSecrets();
    } catch {
        return false;
    }

    return hasValidTag(key, secrets);
};

// The accounts' counts and key lookups, as forward() reaches them. A test
// swaps a field for a fake.
export const accessDeps: AccessDeps = {
    verifier: createKeyVerifier(keyDb, cacheLifetimes(process.env.API_KEY_CACHE_S)),
    tagValid: keyTagValid,
    hitAddress: hit,
    admit,
    anonymousLimits: {
        address: LIMITS,
        cookieless: COOKIELESS_LIMITS,
        backstop: BACKSTOP_LIMITS,
        daily: ANONYMOUS_DAILY_LIMITS,
        dailyAddress: ADDRESS_DAILY_LIMITS,
    },
    visitorLimits: visitorLimitsOn,
    visitor: readVisitor,
    hitAccount: (surface, accountId, limit) => hitKey(surface, `acct:${accountId}`, limit),
    hitDaily,
    refundDaily,
    defaultLimit: KEYED_LIMIT,
    defaultDailyLimit: ACCOUNT_DAILY_LIMIT,
};

// One structured line per call that carried a key. The key's public id and
// the account are named; the key and its hash never are.
const logKeyUse = (surface: Surface | undefined, { identity, outcome }: Access): void => {
    if (!outcome) {
        return;
    }

    console.log(
        JSON.stringify({
            severity: 'INFO',
            message: 'api key call',
            surface: surface ?? null,
            outcome,
            keyId: identity.kind === 'keyed' ? identity.keyId : null,
            accountId: identity.kind === 'keyed' ? identity.accountId : null,
        }),
    );
};

/**
 * Count an anonymous call on `surface` from `req` as forward() does, by
 * visitor or by address (src/lib/proxy/access), any key ignored. For a
 * caller that counts before forward() runs and passes the result as
 * `counted`. `daily` says whether the call spends the daily allowances.
 */
export const countAnonymous = (
    req: NextRequest,
    surface: Surface,
    { daily }: { daily: boolean },
): Promise<Access> =>
    decideAccess(accessDeps, {
        surface,
        keys: false,
        headers: req.headers,
        ip: clientIp(req),
        daily,
    });

export type ForwardOptions = {
    // Which allowance applies (see rateLimit's LIMITS); unset, no limit.
    surface?: Surface;
    // The decision on a call the caller has already counted as anonymous
    // (the Studio proxy counts before it reads a body, with countAnonymous),
    // so forward() counts nothing more: a key on it is stripped and ignored.
    counted?: Access;
    // The upstream URL to hit (path + query already resolved).
    target: string;
    // Whether the target is a first-party dfo-apis `/internal/*` route, sent
    // with the site's proof (apisFirstPartyFetch) and no redirect.
    firstParty?: boolean;
    // A bearer the proxy attaches on the caller's behalf; when unset, the
    // caller's own Authorization header goes through instead.
    bearer?: string;
    // Mint a visitor token for the verified key owner, signed-in user or guest.
    visitorToken?: (headers: Headers, userId: string | null) => string | undefined;
    // Send a caller's API key to dfo-apis as it came, in place of a visitor
    // token for its account. dfo-apis then applies and counts its limits.
    passKey?: boolean;
    // A public component create requires a verified visitor at this gateway.
    requireVisitor?: boolean;
    // Carry a server-minted visitor token to the Studio harness.
    studioVisitorToken?: () => Promise<string | undefined>;
    studioAddress?: () => string | undefined;
    // Keep an editable component JSON representation stable through the gateway.
    identityEncoding?: boolean;
    // The x-dfo-caller value to send to an upstream other than dfo-apis,
    // which gets its own (src/lib/proxy/caller), resolved once after the rate
    // limit and admit checks, as `account` is. Any value the client sent is
    // dropped either way.
    caller?: () => Promise<string | undefined>;
    // The x-dfo-account digest to send to an upstream other than dfo-apis
    // (src/lib/proxy/account), resolved once after the rate limit and admit
    // checks so a refused call costs no lookup. Any value the client sent is
    // dropped either way.
    account?: () => Promise<string | undefined>;
    // Headers carried beyond the defaults (src/lib/proxy/headers).
    pass?: HeaderPass;
    // How the x-dfo-caller digest sent to dfo-apis folds the client address
    // (src/lib/proxy/caller); unset, limiterBucket's /64.
    callerBucket?: CallerBucket;
    // What to answer when the upstream is unreachable.
    unreachable: string;
    // How long the relay waits on the upstream: `headersMs` for its status
    // and headers, `bodyIdleMs` between chunks of a body that is not an event
    // stream (an event stream's reader holds its own stall timeout). Past
    // either, the upstream call is cancelled: before the first byte the
    // client gets the unreachable problem, after it the body errors. Unset,
    // the relay waits as long as the client does. `streamMs`, when set, caps
    // the whole of an event stream, from its headers: past it the upstream
    // call is cancelled and the stream ends.
    timeouts?: { headersMs: number; bodyIdleMs: number; streamMs?: number };
    // The request body to send in place of the client's, which the caller has
    // already read, or prepares after the caller is admitted.
    body?: string | (() => Promise<string | Response>);
    // Runs after the rate limit and before the upstream call; a Response it
    // returns is the answer instead (the Studio's prompt allowance).
    admit?: () => Promise<Response | null>;
    // Whether the call is a read any origin may make (the Graph route's GET or
    // HEAD of a PUBLIC_GRAPH_PATHS path): the proxy's own answers to it, a
    // refusal or an unreachable upstream, carry PUBLIC_READ_CORS. The
    // upstream's answers carry the CORS headers it sends.
    publicRead?: boolean;
    // Runs before the upstream call, with the headers that call goes with, so a
    // read it makes names the same caller. A Response it returns is relayed as
    // the upstream's own, in place of the call, and a throw answers as an
    // unreachable upstream.
    guard?: (headers: Headers) => Promise<Response | null>;
    // Reshapes the upstream response, answered to a call sent with `headers`,
    // before it is relayed (/openapi.json's public document). A throw, such as
    // a body that fails while it is read, answers as an unreachable upstream.
    rewrite?: (upstream: Response, headers: Headers) => Promise<Response>;
    // The signed-in user's id for a call with no valid API key, null for a
    // guest. dfo-apis counts a relayed caller in the tier the site vouches
    // for, so a call to it from a signed-in browser names the user's account
    // in x-dfo-caller, as a keyed call names its key's account. A read that
    // rejects, or has not answered within SESSION_TIMEOUT_MS, sends the call
    // as anonymous. Unset, no session is read.
    sessionUser?: () => Promise<string | null>;
    // Whether the upstream counts the call (the `/v2` gateway: dfo-apis counts
    // every caller the site names). forward() then checks a key and names the
    // caller, the key's account, else the signed-in user's, else the address,
    // and counts nothing itself (identifyCaller in ./access), so the
    // upstream's 429 and quota headers are the only ones the client gets. A
    // CORS preflight still spends the 'preflight' allowance.
    upstreamCounts?: boolean;
    // Reshapes every answer the proxy makes itself, a refusal or an
    // unreachable upstream, before it goes out: the `/v2` gateway's problem
    // shape (v2ProblemOf in ./problem).
    ownAnswer?: (answer: Response) => Promise<Response>;
};

// How long forward() waits on a session read before it names the caller by
// address instead.
const SESSION_TIMEOUT_MS = 1_000;

/** The account caller of the signed-in user `sessionUser` reads, or
 *  undefined for a guest, a read that fails and a read past the timeout. */
const sessionId = async (sessionUser: () => Promise<string | null>): Promise<string | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        const userId = await Promise.race([
            sessionUser(),
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`no answer within ${SESSION_TIMEOUT_MS} ms`)),
                    SESSION_TIMEOUT_MS,
                );
            }),
        ]);

        return userId;
    } catch (error) {
        // A session read error can carry the cookie it read, so only its name.
        console.error(
            'forward: the session was not read for x-dfo-caller',
            error instanceof Error ? error.name : 'unknown',
        );

        return null;
    } finally {
        clearTimeout(timer);
    }
};

// The visitor sees a refused first-party read as the card's failure alone, so the log names its
// cause: a wrong proof and an unset one among them.
const logFirstPartyFailure = (
    target: string,
    { status, code }: { status?: number; code?: unknown },
): void =>
    console.error('first-party read failed', { path: new URL(target).pathname, status, code });

// The body of a first-party refusal is read before it is relayed, to log its code. A problem
// document is about a kilobyte.
const REFUSAL_MAX_BYTES = 65_536;
const REFUSAL_TIMEOUT_MS = 5_000;

/** The whole of a refusal's `body`, or null when it fails, runs past
 *  REFUSAL_MAX_BYTES or is not all here within REFUSAL_TIMEOUT_MS. */
const readRefusal = async (body: ReadableStream<Uint8Array> | null): Promise<Buffer | null> => {
    if (!body) return Buffer.alloc(0);

    const reader = body.getReader();
    const deadline = Date.now() + REFUSAL_TIMEOUT_MS;
    const chunks: Uint8Array[] = [];
    let size = 0;

    try {
        for (;;) {
            const { done, value } = await readWithin(reader, Math.max(0, deadline - Date.now()));

            if (done) return Buffer.concat(chunks);

            size += value.byteLength;

            if (size > REFUSAL_MAX_BYTES) throw new Error('the refusal is too long');

            chunks.push(value);
        }
    } catch (error) {
        void reader.cancel(error).catch(() => {});

        return null;
    }
};

const problemCode = (body: Buffer): unknown => {
    try {
        return asRecord(JSON.parse(body.toString()))?.code;
    } catch {
        return undefined;
    }
};

// Whether `target` is on dfo-apis, read from SEARCH_API_BASE at call time as
// src/lib/apisAuth reads it.
export const isApisTarget = (target: string): boolean => {
    const base = process.env.SEARCH_API_BASE?.trim();

    return (
        base !== undefined && URL.canParse(base) && new URL(target).origin === new URL(base).origin
    );
};

const isEventStream = (headers: Headers): boolean =>
    /^text\/event-stream\s*(?:;|$)/i.test(headers.get('content-type') ?? '');

// One read of `reader`, rejecting when `idleMs` passes first; unset, no bound.
const readWithin = async (
    reader: ReadableStreamDefaultReader<Uint8Array>,
    idleMs: number | undefined,
): Promise<ReadableStreamReadResult<Uint8Array>> => {
    if (idleMs === undefined) {
        return reader.read();
    }

    let timer: ReturnType<typeof setTimeout> | undefined;

    try {
        return await Promise.race([
            reader.read(),
            new Promise<never>((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`the upstream body sent nothing for ${idleMs} ms`)),
                    idleMs,
                );
            }),
        ]);
    } finally {
        clearTimeout(timer);
    }
};

// Reads the first chunk of `body`, rejecting if the upstream fails first, and
// returns a stream that yields that chunk and then pulls the rest as the
// client reads, so nothing more is buffered. With `idleMs`, a read that waits
// longer cancels the upstream body: the first rejects, a later one errors the
// stream.
const peeked = async (
    body: ReadableStream<Uint8Array>,
    idleMs?: number,
): Promise<ReadableStream<Uint8Array>> => {
    const reader = body.getReader();
    let first: ReadableStreamReadResult<Uint8Array>;

    try {
        first = await readWithin(reader, idleMs);
    } catch (error) {
        await reader.cancel(error).catch(() => {});
        throw error;
    }

    return new ReadableStream<Uint8Array>({
        start(controller) {
            if (first.done) {
                controller.close();
            } else {
                controller.enqueue(first.value);
            }
        },
        async pull(controller) {
            try {
                const { done, value } = await readWithin(reader, idleMs);

                if (done) {
                    controller.close();
                } else {
                    controller.enqueue(value);
                }
            } catch (error) {
                await reader.cancel(error).catch(() => {});
                controller.error(error);
            }
        },
        cancel: (reason) => reader.cancel(reason),
    });
};

/**
 * `refusal` with the call's x-dfo-limit-tier, which `admit` answers after the
 * call spent its count: the Studio's prompt allowance, for one, answers a 429
 * of its own. The rate headers stay off, since they describe a count other
 * than the one that refused. A refusal that names a tier keeps its own.
 */
const withTier = (refusal: Response, { tier }: Access): Response => {
    if (!tier || refusal.headers.has(LIMIT_TIER_HEADER)) {
        return refusal;
    }

    const headers = new Headers(refusal.headers);

    headers.set(LIMIT_TIER_HEADER, tier);

    return new Response(refusal.body, {
        status: refusal.status,
        statusText: refusal.statusText,
        headers,
    });
};

/** `answer`, which the proxy made itself, with PUBLIC_READ_CORS added. */
const withPublicCors = (answer: Response): Response => {
    const headers = new Headers(answer.headers);

    for (const [name, value] of Object.entries(PUBLIC_READ_CORS)) {
        headers.set(name, value);
    }

    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
};

const KEYED_CACHE = 'private, no-store';
const CREDENTIAL_VARY = ['Authorization', 'X-API-Key'];

/** Whether a call carries a credential header, whatever its value. */
export const carriesCredential = (headers: Headers): boolean =>
    headers.has('authorization') || headers.has(API_KEY_HEADER);

const directivesOf = (cacheControl: string | null): Set<string> =>
    new Set(
        (cacheControl ?? '').split(',').map((part) => part.split('=')[0]!.trim().toLowerCase()),
    );

/**
 * Whether any cache, a browser's private one included, may store an answer
 * that has `cacheControl`. An answer with none is the proxy's own refusal,
 * since a relayed answer gets `no-cache` at least.
 */
const anyCacheable = (cacheControl: string | null): boolean =>
    cacheControl !== null && !directivesOf(cacheControl).has('no-store');

/** Whether a shared cache may store an answer that has `cacheControl`. */
export const sharedCacheable = (cacheControl: string | null): boolean => {
    const directives = directivesOf(cacheControl);

    if (directives.has('no-store') || directives.has('private')) {
        return false;
    }

    return ['public', 's-maxage', 'max-age'].some((name) => directives.has(name));
};

const appendVary = (headers: Headers, names: readonly string[]): void => {
    const present = new Set(
        (headers.get('vary') ?? '').split(',').map((name) => name.trim().toLowerCase()),
    );

    if (present.has('*')) {
        return;
    }

    for (const name of names) {
        if (!present.has(name.toLowerCase())) {
            headers.append('Vary', name);
        }
    }
};

/**
 * Apply the module comment's caching rule to `response`, the headers of the
 * answer to a call with `request` headers. Returns whether a shared cache may store the
 * answer.
 */
export const cacheForCaller = (request: Headers, response: Headers): boolean => {
    if (carriesCredential(request)) {
        response.set('Cache-Control', KEYED_CACHE);

        return false;
    }

    const cacheControl = response.get('cache-control');

    if (anyCacheable(cacheControl)) {
        appendVary(response, CREDENTIAL_VARY);
    }

    return sharedCacheable(cacheControl);
};

/**
 * forward() before the caching rule, for forwardDatasets, which sets a read's
 * Cache-Control itself and then applies the rule (cacheForCaller).
 */
export const relay = async (req: NextRequest, options: ForwardOptions): Promise<Response> => {
    // An answer the proxy makes itself, rather than relays.
    const own = async (made: Response): Promise<Response> => {
        const answer = options.ownAnswer ? await options.ownAnswer(made) : made;

        return options.publicRead ? withPublicCors(answer) : answer;
    };
    // A CORS preflight (an OPTIONS that carries both Origin and
    // Access-Control-Request-Method) spends the 'preflight' allowance, so it
    // cannot spend the last call of the allowance of the read it clears, and it
    // goes upstream with no body. Any other OPTIONS counts on its surface and
    // is forwarded as it came.
    const isPreflight =
        req.method === 'OPTIONS' &&
        req.headers.has('origin') &&
        req.headers.has('access-control-request-method');
    const surface: Surface | undefined =
        options.surface !== undefined && isPreflight ? 'preflight' : options.surface;
    // Who the caller is and whether it is within its allowance, decided once.
    const honorsKeys = options.counted === undefined && surfaceHonorsKeys(surface);
    const keysOn = keysEnabled();
    const access: Access =
        options.counted ??
        (options.upstreamCounts && !isPreflight
            ? await identifyCaller(accessDeps, {
                  surface,
                  keys: honorsKeys && keysOn,
                  headers: req.headers,
                  keyLimits: options.visitorToken && !options.passKey ? accessDeps : undefined,
              })
            : await decideAccess(accessDeps, {
                  surface,
                  keys: honorsKeys && keysOn,
                  headers: req.headers,
                  ip: clientIp(req),
                  daily: true,
              }));

    logKeyUse(surface, access);

    if (access.refusal) {
        return own(access.refusal);
    }

    const limitHeaders = options.upstreamCounts && !isPreflight ? {} : limitHeadersOf(access);

    const refusal = await options.admit?.();

    if (refusal) {
        return own(withTier(refusal, access));
    }

    const headers = upstreamRequestHeaders(req.headers, new Headers(), options.pass?.request);

    if (options.identityEncoding) headers.set('accept-encoding', 'identity');

    // A key this site cannot look up goes too, since dfo-apis checks it itself.
    const presented =
        options.passKey && (access.outcome === 'allowed' || access.outcome === 'unavailable')
            ? readApiKey(req.headers)
            : undefined;
    const passedKey = presented?.kind === 'key' ? presented.key : undefined;
    const callerAuth = req.headers.get('authorization');
    const apisTarget = isApisTarget(options.target);
    const userId =
        access.identity.kind === 'keyed'
            ? access.identity.accountId
            : apisTarget && options.sessionUser && !isPreflight
              ? await sessionId(options.sessionUser)
              : null;
    const accountName = userId ? accountCaller(userId) : undefined;
    let visitor: string | undefined;
    let studioVisitor: string | undefined;

    try {
        if (!isPreflight && apisTarget && !passedKey) {
            visitor = options.visitorToken?.(req.headers, userId);
        }

        if (!apisTarget) studioVisitor = await options.studioVisitorToken?.();
    } catch (error) {
        failedOperation('visitor_credential', error);

        return own(
            problem({
                status: 503,
                code: 'service_unavailable',
                detail: 'Visitor credentials are unavailable.',
                retryable: true,
            }),
        );
    }

    if (options.requireVisitor && !visitor && !passedKey) {
        return own(
            problem({
                status: 401,
                code: 'unauthorized',
                detail: 'Sign in, verify a guest session or use an API key to create a component.',
                retryable: false,
                headers: {
                    'WWW-Authenticate': v2Challenge({
                        error: 'insufficient_scope',
                        scope: 'components',
                    }),
                },
            }),
        );
    }

    const bearer = passedKey ?? visitor ?? options.bearer;

    if (bearer) {
        headers.set('authorization', `Bearer ${bearer}`);
    } else if (callerAuth && !apisTarget && !carriesKey(callerAuth)) {
        headers.set('authorization', callerAuth);
    }

    headers.delete(API_KEY_HEADER);

    if (studioVisitor) headers.set('x-dfo-visitor-token', studioVisitor);

    const studioAddress = !apisTarget && options.studioAddress?.();
    if (studioAddress) headers.set('x-dfo-studio-address', studioAddress);

    if (apisTarget) {
        setApisCaller(headers, req.headers, undefined, accountName, options.callerBucket);

        if (isDocsPlaygroundCall(req)) {
            headers.set(SOURCE_HEADER, DOCS_PLAYGROUND_SOURCE);
        }
    } else {
        setCaller(headers, await options.caller?.());
        setAccount(headers, await options.account?.());
    }

    const sentBody = typeof options.body === 'function' ? await options.body() : options.body;
    if (sentBody instanceof Response) return own(withTier(sentBody, access));

    const hasBody = req.method !== 'GET' && req.method !== 'HEAD' && !isPreflight;
    const streamed = hasBody && sentBody === undefined;
    // Cancels the upstream call when the client leaves, or when its headers
    // take longer than `timeouts.headersMs`.
    const call = new AbortController();
    const leave = () => call.abort(req.signal.reason);
    const headersTimer = options.timeouts
        ? setTimeout(
              () => call.abort(new Error('the upstream sent no headers in time')),
              options.timeouts.headersMs,
          )
        : undefined;
    let upstream: Response;
    const guarded = async () => {
        try {
            return await options.guard?.(headers);
        } catch (error) {
            // A client that left aborted the call itself.
            if (!req.signal.aborted) {
                console.error(
                    `relay failed before the upstream call: ${new URL(options.target).pathname}`,
                    error,
                );
            }

            throw error;
        }
    };

    if (req.signal.aborted) leave();
    req.signal.addEventListener('abort', leave, { once: true });

    try {
        upstream =
            (await guarded()) ??
            (await apisCall(options.firstParty ? apisFirstPartyFetch : apisFetch, options.target, {
                method: req.method,
                headers,
                body: hasBody ? (sentBody ?? req.body) : undefined,
                // A streamed request body needs this in Node's fetch.
                ...(streamed ? { duplex: 'half' } : {}),
                cache: 'no-store',
                redirect: 'manual',
                // A client that leaves takes the upstream call with it, a body
                // that has gone quiet included.
                signal: call.signal,
            } as RequestInit));
    } catch (error) {
        if (options.firstParty && !req.signal.aborted) {
            const refused = error instanceof ApisProofError || error instanceof ApisRedirectError;

            logFirstPartyFailure(options.target, {
                code: refused ? error.code : 'backend_unreachable',
            });
        }

        // No response, so the upstream is taken not to have received the
        // call: a connection reset after the body went out reads the same.
        return own(unreachableProblem(options.unreachable, limitHeaders));
    } finally {
        clearTimeout(headersTimer);
    }

    if (options.firstParty && upstream.status >= 400) {
        const { status, statusText, headers: refusalHeaders } = upstream;
        const refusalBody = await readRefusal(upstream.body);
        const code = refusalBody ? problemCode(refusalBody) : 'body_unread';

        // `not_found` answers for a component that is not there or not the caller's to read, and
        // also for the route itself where the API mounts its service or datasets group and not
        // components, so that misconfiguration logs nothing here. A 404 with no such code is a
        // route no /v2 app claims.
        if (code !== 'not_found' && !req.signal.aborted) {
            logFirstPartyFailure(options.target, { status, code });
        }

        if (!refusalBody) {
            const retryAfter = refusalHeaders.get('retry-after');

            return own(
                unreadRefusalProblem(
                    options.unreachable,
                    { ...limitHeaders, ...(retryAfter ? { 'Retry-After': retryAfter } : {}) },
                    status,
                ),
            );
        }

        upstream = new Response(new Uint8Array(refusalBody), {
            status,
            statusText,
            headers: refusalHeaders,
        });
    }

    // The upstream answered `status`, so it received the call, and the
    // problem document says so (upstream_status).
    const earlyFailure = (error: unknown, status: number): Promise<Response> => {
        // A client that left aborted the read itself, so no one is answered.
        if (!req.signal.aborted) {
            console.error(
                `relay failed before the first byte: ${new URL(options.target).pathname}`,
                error,
            );
        }

        return own(unreachableProblem(options.unreachable, limitHeaders, status));
    };

    if (options.rewrite) {
        const { status } = upstream;

        try {
            upstream = await options.rewrite(upstream, headers);
        } catch (error) {
            return earlyFailure(error, status);
        }
    }

    const out = clientResponseHeaders(
        upstream.headers,
        new Headers({ 'Cache-Control': 'no-cache', ...limitHeaders }),
        options.pass?.response,
    );

    let body: ReadableStream<Uint8Array> | null = upstream.body;

    if (body && isEventStream(upstream.headers) && options.timeouts?.streamMs !== undefined) {
        const streamTimer = setTimeout(
            () => call.abort(new Error('the event stream ran past its total duration')),
            options.timeouts.streamMs,
        );

        streamTimer.unref();
        call.signal.addEventListener('abort', () => clearTimeout(streamTimer), { once: true });
        body = body.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
                flush: () => clearTimeout(streamTimer),
            }),
        );
    }

    if (body && !isEventStream(upstream.headers)) {
        try {
            body = await peeked(body, options.timeouts?.bodyIdleMs);
        } catch (error) {
            return earlyFailure(error, upstream.status);
        }
    }

    return new Response(body, { status: upstream.status, headers: out });
};

/** forward() with the caching rule applied to whatever it answers. */
export const forward = async (req: NextRequest, options: ForwardOptions): Promise<Response> => {
    const answer = await relay(req, options);

    if (options.identityEncoding) return preserveValidator(req, answer);

    // The rule changes nothing, so the answer goes out as it is.
    if (!carriesCredential(req.headers) && !anyCacheable(answer.headers.get('cache-control'))) {
        return answer;
    }

    const headers = new Headers(answer.headers);

    cacheForCaller(req.headers, headers);

    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
};

const preserveValidator = (req: NextRequest, answer: Response): Response => {
    const headers = new Headers(answer.headers);

    cacheForCaller(req.headers, headers);

    const cache = headers.get('cache-control') ?? 'no-store';

    if (!cache.split(',').some((directive) => directive.trim().toLowerCase() === 'no-transform')) {
        headers.set('Cache-Control', `${cache}, no-transform`);
    }

    return new Response(answer.body, {
        status: answer.status,
        statusText: answer.statusText,
        headers,
    });
};

// A static asset's request and response headers: conditional requests out,
// type and caching back, so the browser's cache works through the proxy.
const ASSET_REQUEST_HEADERS = ['accept', 'if-none-match', 'if-modified-since'];
const ASSET_TIMEOUT_MS = 10_000;
const ASSET_RESPONSE_HEADERS = [
    'content-type',
    'content-length',
    'cache-control',
    'etag',
    'last-modified',
    'access-control-allow-origin',
];

/**
 * GET a public static asset from `target` and return it with its own type
 * and cache headers. No token, no caller and no limit, since the asset is
 * public upstream too. Gives up after ASSET_TIMEOUT_MS with a 502 problem
 * document.
 */
export const forwardAsset = async (req: NextRequest, target: string): Promise<Response> => {
    const headers = new Headers();

    pick(req.headers, ASSET_REQUEST_HEADERS, headers);

    let upstream: Response;

    try {
        upstream = await apisCall(fetch, target, {
            headers,
            cache: 'no-store',
            redirect: 'manual',
            signal: AbortSignal.timeout(ASSET_TIMEOUT_MS),
        });
    } catch (error) {
        console.error(`asset fetch failed: ${new URL(target).pathname}`, error);

        return unreachableProblem('The upstream asset is unreachable.', {});
    }

    const out = new Headers();

    pick(upstream.headers, ASSET_RESPONSE_HEADERS, out);
    dropEncodedLength(upstream.headers, out);

    return new Response(upstream.body, { status: upstream.status, headers: out });
};
