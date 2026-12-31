import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * Names the caller upstream as `x-dfo-caller: ip:<digest>`, where the digest
 * is HMAC-SHA-256 of the client address's bucket (limiterBucket: an IPv6
 * address as its /64, an IPv4-mapped one as its IPv4 address) keyed by
 * CALLER_HMAC_KEY, hex, cut to 32 characters. dfo-apis computes the same
 * digest for a caller that reaches it directly, so both paths share one key
 * per client. The raw address never leaves the site.
 *
 * The client IP is the X-Forwarded-For entry TRUSTED_PROXY_HOPS places from
 * the right. Each proxy appends the address it saw, so entries to the left
 * of the ones our own front end added are whatever the client sent. On a
 * bare Cloud Run URL the front end appends one entry, so the default 0
 * (the rightmost entry) is the client. Each load balancer in front adds
 * one hop.
 *
 * Without CALLER_HMAC_KEY no caller is sent, and one warning is logged.
 *
 * dfo-apis believes x-dfo-caller only beside `x-dfo-caller-principal`
 * carrying the secret it shares with the site (DFO_CALLER_PRINCIPAL), and
 * resolves any other request from its own view of the client address. Beside
 * the secret goes `x-dfo-surface` (requestSurface), which dfo-apis logs on
 * each data delivery.
 */
export const CALLER_HEADER = 'x-dfo-caller';
export const CALLER_PRINCIPAL_HEADER = 'x-dfo-caller-principal';
export const SURFACE_HEADER = 'x-dfo-surface';

/** Where a call to dfo-apis comes from: the site's own pages, or an outside caller. */
export type ApisSurface = 'website' | 'api';

// The hostname of an http or https URL such as a Referer or an Origin, null
// for anything else, `null` included.
const urlHostname = (value: string | null): string | null => {
    const url = URL.parse(value ?? '');

    return url && /^https?:$/.test(url.protocol) ? url.hostname || null : null;
};

// The hostname a Host header names, without its port.
const hostHostname = (host: string | null): string | null =>
    host ? URL.parse(`http://${host}`)?.hostname || null : null;

/**
 * The surface of a proxied request: `website` for a fetch from one of the
 * site's own pages, and `api` for anything else, such as an SDK, a script or
 * a page on another site. The site's pages call the same /api/v1 routes
 * outside callers do, so the route cannot tell them apart.
 *
 * A request that sends Sec-Fetch-Site is `website` only for `same-origin`.
 * Safari before 16.4, in-app browsers and some bots send none, so a request
 * without it is `website` when its Referer's hostname is the one its Host
 * header names. A request with no http or https Referer uses its Origin's
 * hostname the same way. Hostnames are compared with ports and case ignored.
 * Every header here is a client claim, which any non-browser client can forge,
 * so the surface is for counting only. The site's own share calls always send
 * `website`.
 */
export const requestSurface = (incoming: Headers): ApisSurface => {
    const site = incoming.get('sec-fetch-site');

    if (site !== null) {
        return site === 'same-origin' ? 'website' : 'api';
    }

    const own = hostHostname(incoming.get('host'));
    const from = urlHostname(incoming.get('referer')) ?? urlHostname(incoming.get('origin'));

    return own !== null && from === own ? 'website' : 'api';
};

const DIGEST_LENGTH = 32;

export type CallerConfig = { key: string; hops: number };

/** Read TRUSTED_PROXY_HOPS from env (default 0), or say why it cannot be used. */
export const trustedHops = (
    env: Record<string, string | undefined>,
): number | { problem: string } => {
    const rawHops = env.TRUSTED_PROXY_HOPS?.trim() || '0';

    if (!/^\d+$/.test(rawHops)) {
        return { problem: `TRUSTED_PROXY_HOPS is not a non-negative integer: ${rawHops}` };
    }

    return Number(rawHops);
};

/**
 * Throw when TRUSTED_PROXY_HOPS in `env` is malformed, so a server that would
 * mis-key its rate limit and caller digest fails at startup. The per-call
 * paths (limiterKeyFor, callerConfig) still degrade rather than guess.
 */
export const assertTrustedHops = (env: Record<string, string | undefined>): void => {
    const hops = trustedHops(env);

    if (typeof hops !== 'number') {
        throw new Error(hops.problem);
    }
};

/** Read the resolver's settings from env, or say why it cannot run. */
export const callerConfig = (
    env: Record<string, string | undefined>,
): CallerConfig | { problem: string } => {
    const key = env.CALLER_HMAC_KEY;

    if (!key) {
        return { problem: 'CALLER_HMAC_KEY is unset' };
    }

    const hops = trustedHops(env);

    return typeof hops === 'number' ? { key, hops } : hops;
};

/**
 * The client's address in an X-Forwarded-For value: the entry `hops` places
 * from the right, or undefined when it is missing or is not an IP address.
 * The rate limiter and the caller digest both key on it.
 */
export const clientAddress = (forwardedFor: string | null, hops: number): string | undefined => {
    const entries = forwardedFor?.split(',').map((entry) => entry.trim()) ?? [];
    const ip = entries[entries.length - 1 - hops];

    return ip && isIP(ip) ? ip : undefined;
};

const LOCAL_ADDRESS = 'local';

/**
 * The rate limiter's key resolver for `hops` (see trustedHops): the client
 * address in an X-Forwarded-For value, or 'local' when it is missing. A
 * malformed TRUSTED_PROXY_HOPS logs one error through `log` and keys every
 * call as 'local', the same refusal callerConfig makes, rather than guess
 * which entry is the client.
 */
export const limiterKeyFor = (
    hops: number | { problem: string },
    log: (message: string) => void = console.error,
): ((forwardedFor: string | null) => string) => {
    if (typeof hops !== 'number') {
        let logged = false;

        return () => {
            if (!logged) {
                logged = true;
                log(`${hops.problem}; rate-limiting /api and /mcp by an unknown client address`);
            }

            return LOCAL_ADDRESS;
        };
    }

    return (forwardedFor) => clientAddress(forwardedFor, hops) ?? LOCAL_ADDRESS;
};

// An IPv6 address as its eight 16-bit groups, a trailing dotted quad read
// as the last two.
const ipv6Groups = (address: string): number[] => {
    const [head = '', tail] = address.split('%')[0]!.split('::');
    const groups = (part: string) =>
        part
            ? part.split(':').flatMap((group) => {
                  if (!group.includes('.')) {
                      return [parseInt(group, 16)];
                  }

                  const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number);

                  return [a * 256 + b, c * 256 + d];
              })
            : [];
    const left = groups(head);
    const right = groups(tail ?? '');

    return tail === undefined
        ? left
        : [...left, ...Array(8 - left.length - right.length).fill(0), ...right];
};

/** The IPv6 block, in bits, a caller digest folds an address to by default. */
export const IPV6_BLOCK = 64;

/**
 * The text a caller digest hashes for `address`, as dfo-apis's
 * `fold_address` folds it: an IPv4 address as itself, an IPv4-mapped IPv6
 * address as its IPv4 address, and any other IPv6 address as its block of
 * `ipv6Prefix` bits (1 to 64): the first four groups with the bits past the
 * prefix cleared, in lowercase hex, then `::/` and the prefix. At /64
 * `2001:db8::1` folds to `2001:db8:0:0::/64`, and at /56
 * `2001:db8:1:2ff::1` folds to `2001:db8:1:200::/56`. Anything that is not
 * an IP address, 'local' included, passes through.
 */
export const foldAddress = (address: string, ipv6Prefix: number = IPV6_BLOCK): string => {
    if (!Number.isInteger(ipv6Prefix) || ipv6Prefix < 1 || ipv6Prefix > 64) {
        throw new RangeError(`ipv6Prefix ${ipv6Prefix} is outside 1 to 64`);
    }

    if (isIP(address) !== 6) {
        return address;
    }

    const groups = ipv6Groups(address);

    if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
        const [high = 0, low = 0] = groups.slice(6);

        return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.');
    }

    const kept = groups.slice(0, 4).map((group, index) => {
        const bits = Math.min(Math.max(ipv6Prefix - index * 16, 0), 16);

        return group & ((0xffff << (16 - bits)) & 0xffff);
    });

    return `${kept.map((group) => group.toString(16)).join(':')}::/${ipv6Prefix}`;
};

/**
 * The rate-limit bucket for a client address (see limiterKeyFor): an IPv6
 * address keys by its /64, the block one subscriber is routinely given, so
 * a client cannot take a fresh allowance per source address. An
 * IPv4-mapped IPv6 address keys as its IPv4 address. IPv4 and 'local' pass
 * through.
 */
export const limiterBucket = (address: string): string => foldAddress(address, IPV6_BLOCK);

/** Folds a client address to the text a caller digest hashes: limiterBucket
 *  for most callers, countedBucket for one dfo-apis counts. */
export type CallerBucket = (address: string) => string;

/**
 * The IPv6 block, in bits, dfo-apis keys a caller it counts by address:
 * V2_IPV6_BLOCK in src/dfo_apis/v2/callers.py.
 */
const COUNTED_IPV6_BLOCK = 56;

/**
 * The bucket a caller dfo-apis counts by address falls in: an IPv6 address
 * by its /56 (COUNTED_IPV6_BLOCK), as dfo-apis keys it. The `/v2` gateway's
 * anonymous caller, an MCP client's or Studio visitor's `ip:` key and a Studio
 * guest's prompt allowance all fold by it, so one visitor holds one allowance
 * however it reaches dfo-apis. /api/v1 calls, rate limits and the request log
 * lines of other paths than /mcp keep the /64 (limiterBucket).
 */
export const countedBucket: CallerBucket = (address) => foldAddress(address, COUNTED_IPV6_BLOCK);

/**
 * The caller for an X-Forwarded-For value, or undefined when the client
 * address (see clientAddress) is missing. The address is digested as
 * `bucket` folds it.
 */
export const resolveCaller = (
    forwardedFor: string | null,
    { key, hops }: CallerConfig,
    bucket: CallerBucket = limiterBucket,
): string | undefined => {
    const ip = clientAddress(forwardedFor, hops);

    if (!ip) {
        return undefined;
    }

    const digest = createHmac('sha256', key)
        .update(bucket(ip))
        .digest('hex')
        .slice(0, DIGEST_LENGTH);

    return `ip:${digest}`;
};

/**
 * The caller for an account (the owner of an API key): `user:` and the first
 * 32 hex characters of HMAC-SHA-256 over `"user:" + accountId`, keyed by
 * CALLER_HMAC_KEY as the `ip:` digest is. The account id never leaves the
 * site. The `user:` prefix in the digest's input keeps it apart from an
 * address's.
 */
export const resolveAccountCaller = (accountId: string, { key }: CallerConfig): string =>
    `user:${createHmac('sha256', key).update(`user:${accountId}`).digest('hex').slice(0, DIGEST_LENGTH)}`;

/** Set the resolved caller on upstream headers, dropping any other value. */
export const setCaller = (headers: Headers, caller: string | undefined): void => {
    headers.delete(CALLER_HEADER);

    if (caller) {
        headers.set(CALLER_HEADER, caller);
    }
};

/** What forward() sends dfo-apis to name the caller; see apisCallerFor. */
export type ApisCaller = { principal?: string; caller?: string };

/**
 * The resolver for what names the caller to dfo-apis, from `env`: the
 * DFO_CALLER_PRINCIPAL secret and the caller digest (resolveCaller).
 *
 * Without DFO_CALLER_PRINCIPAL neither is sent, since dfo-apis would ignore
 * the caller, and one warning goes through `log`. With the secret but no
 * usable CALLER_HMAC_KEY or TRUSTED_PROXY_HOPS, the secret goes alone and one
 * error is logged: dfo-apis refuses a call that carries the secret without a
 * caller, which is louder than putting every client of the site on one
 * allowance. A request whose client address cannot be read goes the same way.
 */
export const apisCallerFor = (
    env: Record<string, string | undefined>,
    log: (message: string) => void = console.warn,
): ((forwardedFor: string | null, caller?: string, bucket?: CallerBucket) => ApisCaller) => {
    const principal = env.DFO_CALLER_PRINCIPAL?.trim();
    const config = callerConfig(env);
    let logged = false;
    const logOnce = (message: string) => {
        if (!logged) {
            logged = true;
            log(message);
        }
    };

    if (!principal) {
        return () => {
            logOnce(
                `DFO_CALLER_PRINCIPAL is unset; dfo-apis calls go without ${CALLER_HEADER}, so dfo-apis counts every client of the site as one caller`,
            );

            return {};
        };
    }

    if ('problem' in config) {
        return () => {
            logOnce(
                `${config.problem}; dfo-apis calls carry ${CALLER_PRINCIPAL_HEADER} without ${CALLER_HEADER}, which dfo-apis refuses`,
            );

            return { principal };
        };
    }

    // A call that has already named its caller (an account's, see
    // resolveAccountCaller) sends that name in place of the address's.
    return (forwardedFor, caller, bucket) => ({
        principal,
        caller: caller ?? resolveCaller(forwardedFor, config, bucket),
    });
};

const apisCaller = apisCallerFor(process.env);

/**
 * Set what names the caller on upstream headers bound for dfo-apis, dropping
 * any value already there. The surface goes only beside the principal, since
 * dfo-apis believes it nowhere else.
 */
export const applyApisCaller = (
    headers: Headers,
    { principal, caller }: ApisCaller,
    surface: ApisSurface,
): void => {
    headers.delete(CALLER_PRINCIPAL_HEADER);
    headers.delete(SURFACE_HEADER);

    if (principal) {
        headers.set(CALLER_PRINCIPAL_HEADER, principal);
        headers.set(SURFACE_HEADER, surface);
    }

    setCaller(headers, caller);
};

/**
 * Name the caller of `incoming` on upstream headers bound for dfo-apis, from
 * this process's env (see apisCallerFor and applyApisCaller). `surface`
 * defaults to the one `incoming` shows (requestSurface); a call the site's
 * server makes for a page it renders passes `website`. `named` is the caller
 * the proxy already resolved for an API key's account (accountCaller), which
 * goes in place of the address's. `bucket` folds the address before it is
 * digested, limiterBucket unless the route keys by another.
 */
export const setApisCaller = (
    headers: Headers,
    incoming: Headers,
    surface: ApisSurface = requestSurface(incoming),
    named?: string,
    bucket?: CallerBucket,
): void =>
    applyApisCaller(headers, apisCaller(incoming.get('x-forwarded-for'), named, bucket), surface);

const config = callerConfig(process.env);
let warned = false;

/** The caller for an account, from this process's env, or undefined without CALLER_HMAC_KEY. */
export const accountCaller = (accountId: string): string | undefined =>
    'problem' in config ? undefined : resolveAccountCaller(accountId, config);

/** The caller for an incoming request, from this process's env, its
 *  address folded by `bucket`. */
export const requestCaller = (
    incoming: Headers,
    bucket: CallerBucket = limiterBucket,
): string | undefined => {
    if ('problem' in config) {
        if (!warned) {
            warned = true;
            console.warn(
                `${config.problem}; calls to /mcp and the Studio go upstream without ${CALLER_HEADER} and request logs carry no caller`,
            );
        }

        return undefined;
    }

    return resolveCaller(incoming.get('x-forwarded-for'), config, bucket);
};

/** The `ip:` caller dfo-apis counts an anonymous `incoming` by: its address
 *  folded by countedBucket, from this process's env. */
export const countedCaller = (incoming: Headers): string | undefined =>
    requestCaller(incoming, countedBucket);
