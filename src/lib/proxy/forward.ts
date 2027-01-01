import 'server-only';

import type { NextRequest } from 'next/server';

import { apisCall } from '@/lib/apis/call';
import { apisFetch, apisFirstPartyFetch, ApisRedirectError } from '@/lib/apisAuth';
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
    ADDRESS_DAILY_LIMIT,
    ANONYMOUS_DAILY_LIMIT,
    BACKSTOP_LIMIT,
    COOKIELESS_LIMIT,
    KEYED_LIMIT,
    LIMITS,
    type Surface,
} from './rateLimit';
import { readVisitor, visitorLimitsOn } from './visitor';

/**
 * The platform proxy: the DFO APIs and the MCP servers mirrored under the site's domain, so one
 * public host serves the browser and outside callers alike, and the harness token never reaches a
 * client. src/lib/proxy/access decides who a call is and what it counts against.
 *
 * Upstreams:
 * /v2/*, /v/{cv}, /openapi.json, /codes/{code} → SEARCH_API_BASE (dfo-apis)
 * /api/studio/* → STUDIO_API_BASE (dfo-ai), STUDIO_TOKEN
 * /mcp, /mcp/* → STUDIO_API_BASE/mcp/, MCP_API_TOKEN, and its public assets with no token
 *
 * Credentials: the caller's Authorization never reaches dfo-apis, and a caller's API key goes
 * upstream only as the bearer of a call that sets `passKey`. Only a call to SEARCH_API_BASE's
 * origin gets the site's ID token and the caller secret.
 *
 * Streaming: nothing is buffered here, since SSE and file downloads depend on it. Only the first
 * chunk of a body is read before the response goes out, so a body that fails before its first byte
 * is a logged 502. One that fails later reaches the client as the upstream's status with a body
 * that ends in an error, as a failed event stream always does. Bodies go back unencoded: Next drops
 * a route handler's Content-Encoding, and Cloudflare compresses in production.
 *
 * Caching: an answer to a call that has an Authorization or X-API-Key header, whatever its value
 * and the status, goes out `private, no-store`, so no cache can hand it to a later call that skips
 * the key check and the count. Cloudflare's cache skips such a call by the same test (dfo-infra,
 * infra/stacks/edge/cloudflare_rules.tf). Any other answer that a cache may store adds both headers
 * to its Vary, so no cache answers a keyed call from a keyless copy.
 */
export const STUDIO_API_BASE = process.env.STUDIO_API_BASE ?? 'http://localhost:8080';

const limiterKey = limiterKeyFor(trustedHops(process.env));

export const clientIp = (req: NextRequest): string =>
    limiterKey(req.headers.get('x-forwarded-for'));

// Read per call so a test can set them. Unset, every key is a 401.
const keyTagValid = (key: string): boolean => {
    let secrets: string[];

    try {
        secrets = tagSecrets();
    } catch {
        return false;
    }

    return hasValidTag(key, secrets);
};

export const accessDeps: AccessDeps = {
    verifier: createKeyVerifier(keyDb, cacheLifetimes(process.env.API_KEY_CACHE_S)),
    tagValid: keyTagValid,
    hitAddress: hit,
    admit,
    anonymousLimits: {
        address: LIMITS,
        cookieless: COOKIELESS_LIMIT,
        backstop: BACKSTOP_LIMIT,
        daily: ANONYMOUS_DAILY_LIMIT,
        dailyAddress: ADDRESS_DAILY_LIMIT,
    },
    visitorLimits: visitorLimitsOn,
    visitor: readVisitor,
    hitAccount: (surface, accountId, limit) => hitKey(surface, `acct:${accountId}`, limit),
    hitDaily,
    refundDaily,
    defaultLimit: KEYED_LIMIT,
    defaultDailyLimit: ACCOUNT_DAILY_LIMIT,
};

// Names the key's public id and the account, never the key or its hash.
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
 * For a caller that counts before forward() runs and passes the result as `counted`. Any key is
 * ignored.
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
    surface?: Surface;
    // Set when the caller has already counted the call as anonymous. A key on it is ignored.
    counted?: Access;
    target: string;
    // The target is a dfo-apis `/internal/*` route, sent with the site's proof and no redirect.
    firstParty?: boolean;
    // Attached on the caller's behalf. Unset, the caller's Authorization goes through instead.
    bearer?: string;
    visitorToken?: (headers: Headers, userId: string | null) => string | undefined;
    // Send the caller's API key to dfo-apis, which then applies and counts its limits.
    passKey?: boolean;
    requireVisitor?: boolean;
    studioVisitorToken?: () => Promise<string | undefined>;
    studioAddress?: () => string | undefined;
    // Keep an editable component JSON representation stable through the gateway.
    identityEncoding?: boolean;
    // For an upstream other than dfo-apis. Resolved late, so a refused call costs no lookup.
    caller?: () => Promise<string | undefined>;
    // The x-dfo-account digest, with the same rules as `caller`.
    account?: () => Promise<string | undefined>;
    pass?: HeaderPass;
    // How the x-dfo-caller digest folds the client address. Unset, limiterBucket's /64.
    callerBucket?: CallerBucket;
    unreachable: string;
    // `headersMs` bounds the wait for the upstream's status and headers, and `bodyIdleMs` the wait
    // between chunks of a body that is not an event stream, whose reader has its own stall timeout.
    // `streamMs` caps the whole of an event stream, from its headers. Unset, the relay waits as
    // long as the client does.
    timeouts?: { headersMs: number; bodyIdleMs: number; streamMs?: number };
    // Sent in place of the client's body. A function runs after the caller is admitted.
    body?: string | (() => Promise<string | Response>);
    // Runs after the rate limit. A Response it returns is the answer instead.
    admit?: () => Promise<Response | null>;
    onUpstream?: (step: 'sent' | 'refused') => void;
    // Runs before the upstream call, with that call's headers, so a read it makes names the same
    // caller. A Response it returns is relayed as the upstream's, and a throw answers as an
    // unreachable upstream.
    guard?: (headers: Headers) => Promise<Response | null>;
    // A throw answers as an unreachable upstream.
    rewrite?: (upstream: Response, headers: Headers) => Promise<Response>;
    // Null for a guest. Read for a call to dfo-apis with no valid API key, since dfo-apis counts a
    // relayed caller in the tier the site vouches for. A read that rejects, or takes longer than
    // SESSION_TIMEOUT_MS, sends the call as anonymous.
    sessionUser?: () => Promise<string | null>;
    // Whether the upstream counts the call (the `/v2` gateway). forward() then checks a key, names
    // the caller and counts nothing, so the upstream's 429 and quota headers are the only ones the
    // client gets. A CORS preflight still spends the 'preflight' allowance.
    upstreamCounts?: boolean;
    // With `upstreamCounts`, the route reads no credential, so none is refused.
    ignoresCredential?: boolean;
    // Reshapes every answer the proxy makes itself, such as into the `/v2` problem shape.
    ownAnswer?: (answer: Response) => Promise<Response>;
};

const SESSION_TIMEOUT_MS = 1_000;

export const sessionId = async (
    sessionUser: () => Promise<string | null>,
): Promise<string | null> => {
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
        // A session read error can contain the cookie it read, so only its name.
        console.error(
            'forward: the session was not read for x-dfo-caller',
            error instanceof Error ? error.name : 'unknown',
        );

        return null;
    } finally {
        clearTimeout(timer);
    }
};

// Named in the log because the visitor sees only that the card failed.
const logFirstPartyFailure = (
    target: string,
    { status, code }: { status?: number; code?: unknown },
): void =>
    console.error('first-party read failed', { path: new URL(target).pathname, status, code });

// The body of a first-party refusal is read before it is relayed, to log its code.
const REFUSAL_MAX_BYTES = 65_536;
const REFUSAL_TIMEOUT_MS = 5_000;

/** Null past REFUSAL_MAX_BYTES or REFUSAL_TIMEOUT_MS, or when the body fails. */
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

// Read from SEARCH_API_BASE at call time, as src/lib/apisAuth reads it.
const isApisTarget = (target: string): boolean => {
    const base = process.env.SEARCH_API_BASE?.trim();

    return (
        base !== undefined && URL.canParse(base) && new URL(target).origin === new URL(base).origin
    );
};

const isEventStream = (headers: Headers): boolean =>
    /^text\/event-stream\s*(?:;|$)/i.test(headers.get('content-type') ?? '');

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

// Rejects if the upstream fails before the first chunk, and otherwise returns a stream that yields
// that chunk and pulls the rest as the client reads, so nothing more is buffered. A read that waits
// past `idleMs` cancels the upstream body.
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

/** The rate headers stay off, since they describe a count other than the one that refused. */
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

const KEYED_CACHE = 'private, no-store';
const CREDENTIAL_VARY = ['Authorization', 'X-API-Key'];

export const carriesCredential = (headers: Headers): boolean =>
    headers.has('authorization') || headers.has(API_KEY_HEADER);

const directivesOf = (cacheControl: string | null): Set<string> =>
    new Set(
        (cacheControl ?? '').split(',').map((part) => part.split('=')[0]!.trim().toLowerCase()),
    );

/**
 * An answer with no Cache-Control is the proxy's refusal: a relayed one gets `no-cache` at least.
 */
const anyCacheable = (cacheControl: string | null): boolean =>
    cacheControl !== null && !directivesOf(cacheControl).has('no-store');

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

const cacheForCaller = (request: Headers, response: Headers): void => {
    if (carriesCredential(request)) {
        response.set('Cache-Control', KEYED_CACHE);

        return;
    }

    if (anyCacheable(response.get('cache-control'))) {
        appendVary(response, CREDENTIAL_VARY);
    }
};

const relay = async (req: NextRequest, options: ForwardOptions): Promise<Response> => {
    const own = async (made: Response): Promise<Response> =>
        options.ownAnswer ? await options.ownAnswer(made) : made;
    // A CORS preflight spends the 'preflight' allowance, so it cannot spend the last call of the
    // read it clears, and goes upstream with no body. Any other OPTIONS counts on its surface and
    // is forwarded as it came.
    const isPreflight =
        req.method === 'OPTIONS' &&
        req.headers.has('origin') &&
        req.headers.has('access-control-request-method');
    const surface: Surface | undefined =
        options.surface !== undefined && isPreflight ? 'preflight' : options.surface;
    const honorsKeys = options.counted === undefined && surfaceHonorsKeys(surface);
    const keysOn = keysEnabled();
    const access: Access =
        options.counted ??
        (options.upstreamCounts && !isPreflight
            ? await identifyCaller(accessDeps, {
                  surface,
                  keys: honorsKeys && keysOn,
                  headers: req.headers,
                  ignoresCredential: options.ignoresCredential,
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
        const answered = await guarded();

        if (!answered && !call.signal.aborted) options.onUpstream?.('sent');

        upstream =
            answered ??
            (await apisCall(options.firstParty ? apisFirstPartyFetch : apisFetch, options.target, {
                method: req.method,
                headers,
                body: hasBody ? (sentBody ?? req.body) : undefined,
                // A streamed request body needs this in Node's fetch.
                ...(streamed ? { duplex: 'half' } : {}),
                cache: 'no-store',
                redirect: 'manual',
                // A client that leaves takes the upstream call with it, a quiet body included.
                signal: call.signal,
            } as RequestInit));
    } catch (error) {
        if (options.firstParty && !req.signal.aborted) {
            logFirstPartyFailure(options.target, {
                code: error instanceof ApisRedirectError ? error.code : 'backend_unreachable',
            });
        }

        // A connection reset after the body went out reads the same as a call never received.
        return own(unreachableProblem(options.unreachable, limitHeaders));
    } finally {
        clearTimeout(headersTimer);
    }

    if (upstream.status >= 400) options.onUpstream?.('refused');

    if (options.firstParty && upstream.status >= 400) {
        const { status, statusText, headers: refusalHeaders } = upstream;
        const refusalBody = await readRefusal(upstream.body);
        const code = refusalBody ? problemCode(refusalBody) : 'body_unread';

        // `not_found` also answers where the API mounts no components group, so that fault logs
        // nothing.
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

export const forward = async (req: NextRequest, options: ForwardOptions): Promise<Response> => {
    const answer = await relay(req, options);

    if (options.identityEncoding) return preserveValidator(req, answer);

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

// Conditional requests out, type and caching back, so the browser's cache works.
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

/** No token, no caller and no limit, since the asset is public upstream too. */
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
