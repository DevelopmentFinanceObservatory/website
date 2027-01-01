import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'), {
    timeoutDuration: 2_000,
});

const COMPACT_JWT = /^[\w-]+\.[\w-]+\.[\w-]+$/;

/** `refused` is a missing or bad token, `unavailable` Google's keys out of reach. */
export type ServiceCaller = 'allowed' | 'refused' | 'unavailable';

// jose's errors for a key set it could not fetch or read. Its other errors are about the token, and
// an error of another kind is a failed fetch.
const KEY_SET_FAULTS = new Set(['ERR_JOSE_GENERIC', 'ERR_JWKS_INVALID', 'ERR_JWKS_TIMEOUT']);

const isTokenFault = (error: unknown): boolean =>
    error instanceof errors.JOSEError && !KEY_SET_FAULTS.has(error.code);

export const verifyServiceCaller = async (
    token: string | null,
    { audience, accounts }: { audience: string; accounts: ReadonlySet<string> },
    keys: JWTVerifyGetKey = googleKeys,
): Promise<ServiceCaller> => {
    if (!token || !COMPACT_JWT.test(token)) {
        return 'refused';
    }

    try {
        const { payload } = await jwtVerify(token, keys, {
            algorithms: ['RS256'],
            audience,
            issuer: GOOGLE_ISSUERS,
            requiredClaims: ['exp', 'iat'],
        });

        return payload.email_verified === true &&
            typeof payload.email === 'string' &&
            accounts.has(payload.email)
            ? 'allowed'
            : 'refused';
    } catch (error) {
        return isTokenFault(error) ? 'refused' : 'unavailable';
    }
};
