import 'server-only';

import {
    createPrivateKey,
    createPublicKey,
    randomBytes,
    sign,
    verify,
    type KeyObject,
} from 'node:crypto';

type Scope = 'builds' | 'components' | 'listed';
type TokenContext =
    | { tier: 'user'; sub: string }
    | { tier: 'guest'; sub: string; adr: string }
    | { tier: 'first-party'; sub: string; scopes: readonly Scope[] };
type Signer = { key: KeyObject; kid: string; issuer: string; audience: string };

/** Whether this server has the settings that sign visitor tokens. `register()`
 *  (src/instrumentation.ts) refuses a production start without them or with a key that cannot sign
 *  (visitorTokensProblem), so only a local server can lack them, and its calls then carry no token. */
export const visitorTokensConfigured = (): boolean =>
    Boolean(process.env.DFO_TOKEN_SIGNING_KEY && process.env.DFO_TOKEN_ISSUER?.trim());

const TOKENS_UNCONFIGURED =
    'DFO_TOKEN_SIGNING_KEY or DFO_TOKEN_ISSUER is unset, so no visitor token can be signed and ' +
    'signed-in and guest calls to the API go out without one.';

const validKid = /^[!-~]{1,128}$/;
const guestId = /^guest_[A-Za-z2-7]{26}$/;
const addressId = /^ip:[0-9a-f]{32}$/;
const INVALID_KEY = 'Visitor token signing requires a P-256 private JWK with a key id.';
let signer: (Signer & { source: string }) | undefined;

const parsedKey = (source: string): Pick<Signer, 'key' | 'kid'> => {
    const jwk: unknown = JSON.parse(source);

    if (
        typeof jwk !== 'object' ||
        jwk === null ||
        !('kid' in jwk) ||
        typeof jwk.kid !== 'string' ||
        !validKid.test(jwk.kid) ||
        !('kty' in jwk) ||
        jwk.kty !== 'EC' ||
        !('crv' in jwk) ||
        jwk.crv !== 'P-256' ||
        !('x' in jwk) ||
        typeof jwk.x !== 'string' ||
        !('y' in jwk) ||
        typeof jwk.y !== 'string' ||
        !('d' in jwk) ||
        typeof jwk.d !== 'string'
    ) {
        throw new Error(INVALID_KEY);
    }

    const { kid, kty, crv, x, y, d } = jwk;

    return { key: createPrivateKey({ key: { kty, crv, x, y, d }, format: 'jwk' }), kid };
};

/** The key read from `source`. A parse error quotes the text around the
 *  fault, so every failure throws one fixed message and no `cause`. */
const readKey = (source: string): Pick<Signer, 'key' | 'kid'> => {
    try {
        return parsedKey(source);
    } catch {
        throw new Error(INVALID_KEY);
    }
};

const signingKey = (): Signer => {
    const source = process.env.DFO_TOKEN_SIGNING_KEY;
    const issuer = process.env.DFO_TOKEN_ISSUER?.trim();
    const audience = process.env.DFO_TOKEN_AUDIENCE?.trim() || 'api.developmentfinance.org';

    if (!source || !issuer) {
        throw new Error('Visitor token signing is unavailable.');
    }

    if (signer?.source === source && signer.issuer === issuer && signer.audience === audience) {
        return signer;
    }

    const { key, kid } = readKey(source);

    signer = { source, key, kid, issuer, audience };

    return signer;
};

const ecdsa = (key: KeyObject) => ({ key, dsaEncoding: 'ieee-p1363' }) as const;

/** Why this server cannot sign visitor tokens, or null when it can: a setting is unset, the key does
 *  not parse, or a signature it makes does not verify against its own public half. The sentence
 *  quotes no part of the key. */
export const visitorTokensProblem = (): string | null => {
    if (!visitorTokensConfigured()) return TOKENS_UNCONFIGURED;

    try {
        const { key } = signingKey();
        const probe = randomBytes(16);
        const signature = sign('sha256', probe, ecdsa(key));

        if (verify('sha256', probe, ecdsa(createPublicKey(key)), signature)) return null;
    } catch {
        // The error can quote the key.
    }

    return `DFO_TOKEN_SIGNING_KEY cannot sign a visitor token. ${INVALID_KEY}`;
};

const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');

export const mintToken = (context: TokenContext, now = Date.now()): string => {
    const { key, kid, issuer, audience } = signingKey();
    const { tier, sub } = context;

    if (!sub || (tier === 'guest' && (!guestId.test(sub) || !addressId.test(context.adr)))) {
        throw new Error('Invalid visitor token identity.');
    }

    const scopes =
        tier === 'guest'
            ? ['components']
            : tier === 'user'
              ? ['builds', 'components']
              : context.scopes;
    const iat = Math.floor(now / 1000);
    const claims = {
        iss: issuer,
        aud: audience,
        sub,
        tier,
        scope: [...new Set(scopes)].join(' '),
        ...(tier === 'guest' ? { adr: context.adr } : {}),
        iat,
        exp: iat + 600,
        jti: randomBytes(16).toString('base64url'),
    };
    const input = `${encode({ alg: 'ES256', typ: 'JWT', kid })}.${encode(claims)}`;
    const signature = sign('sha256', Buffer.from(input), ecdsa(key));

    return `${input}.${signature.toString('base64url')}`;
};

export const mintLibraryToken = (adminId: string): string =>
    mintToken({ tier: 'first-party', sub: adminId, scopes: ['components', 'listed'] });

export const mintDownloadCitationToken = (): string =>
    mintToken({ tier: 'first-party', sub: 'website', scopes: ['components'] });
