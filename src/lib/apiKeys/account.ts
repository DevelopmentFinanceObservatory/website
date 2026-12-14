import 'server-only';

import { getUser } from '@/lib/auth/session';
import { keysEnabled } from '@/lib/proxy/keysSwitch';
import { problem, requestInvalidProblem } from '@/lib/proxy/problem';

import type { ApiKeysData, KeyView } from '@/components/organisms/ApiKeys/state';
import type { KeyKind } from '@/lib/auth/keyTag';
import { MAX_ACCOUNT_BODY_BYTES, readAccountBody } from './accountBody';
import { originsErrorText } from './originLines';
import type { OriginsError } from './origins';
import { keyService } from './server';
import { refuseCrossOrigin } from './sameOrigin';
import { maxKeysPerAccount } from './settings';

// The handlers behind /api/account/api-keys, which the account panel calls
// with fetch. A route handler is a request anyone can send, so each call
// reads the session itself, and a mutating one first checks that it came
// from a page of this site (./sameOrigin). An account only ever acts on its
// own keys: the owner is the session's user and nothing from the caller, and
// a delete goes through the plugin on the request's own session.
// Every answer, a refusal included, is `no-store`, since it holds a key or
// names an account's keys. A refusal is a problem document whose `detail` is
// the message the panel shows.

const NO_STORE = { 'Cache-Control': 'no-store' };

const SIGNED_OUT = 'Your session has ended. Sign in again.';
const NOT_FOUND = 'That key was not found.';

const refuse = (status: 401 | 403 | 404, code: string, detail: string): Response =>
    problem({ status, code, detail, retryable: false, headers: NO_STORE });

const signedOut = () => refuse(401, 'unauthorized', SIGNED_OUT);
const notFound = () => refuse(404, 'not_found', NOT_FOUND);

// An origins refusal points at the body's list. The parser's fault and the
// entry at fault (`error`, `origin`, `max`) ride along for callers that are
// not the panel, which checks each line itself before it sends.
const originsRefusal = (detail: string, fault?: Record<string, unknown>): Response =>
    problem({
        status: 400,
        code: 'request_invalid',
        detail,
        retryable: false,
        extra: { ...fault, pointer: '/allowedOrigins' },
        headers: NO_STORE,
    });

const REFUSALS = {
    label_invalid: () =>
        problem({
            status: 400,
            code: 'request_invalid',
            detail: 'Give the key a name of 1 to 32 characters.',
            retryable: false,
            extra: { pointer: '/label' },
            headers: NO_STORE,
        }),
    name_taken: () =>
        problem({
            status: 400,
            code: 'key_name_taken',
            detail: 'You already have a key with that name. Choose another.',
            retryable: false,
            extra: { pointer: '/label' },
            headers: NO_STORE,
        }),
    cap_reached: () =>
        refuse(
            403,
            'key_cap_reached',
            'You have as many keys as you may hold. Delete one to make another.',
        ),
    no_such_account: () => refuse(404, 'not_found', 'That account was not found.'),
    secret_key_origins: () => originsRefusal('A secret key takes no origins.'),
    keys_unavailable: () =>
        problem({
            status: 503,
            code: 'keys_unavailable',
            detail: 'API keys cannot be made at the moment.',
            retryable: false,
            headers: NO_STORE,
        }),
} as const;

// The parser's fault alone: a service result also carries `ok` and `reason`.
const refuseOrigins = (fault: OriginsError): Response =>
    originsRefusal(originsErrorText(fault), {
        error: fault.error,
        ...('origin' in fault && { origin: fault.origin }),
        ...('max' in fault && { max: fault.max }),
    });

const tooLarge = (): Response =>
    problem({
        status: 413,
        code: 'payload_too_large',
        detail: `The request body is over ${MAX_ACCOUNT_BODY_BYTES} bytes.`,
        retryable: false,
        headers: NO_STORE,
    });

const issued = (key: string) => Response.json({ key }, { headers: NO_STORE });

/** The signed-in user's name, email, limits, keys and key cap. */
export const listKeys = async (request: Request): Promise<Response> => {
    const user = await getUser();

    if (!user) {
        return signedOut();
    }

    const [keys, quota] = await Promise.all([
        keyService.listOwn({ userId: user.id, headers: request.headers }),
        keyService.accountQuota(user.id),
    ]);
    const data: ApiKeysData = {
        user: { name: user.name, email: user.email },
        quota: {
            rateLimit: quota.rateLimit,
            dailyLimit: quota.dailyLimit,
            usedToday: quota.usedToday,
        },
        keys: keys.map((key): KeyView => ({
            id: key.id,
            name: key.name,
            start: key.start,
            tail: key.tail,
            createdAt: key.createdAt.toISOString(),
            lastRequest: key.lastRequest?.toISOString() ?? null,
            dailyCap: key.dailyCap,
            capUsedToday: key.capUsedToday,
            kind: key.kind,
            allowedOrigins: key.allowedOrigins,
        })),
        maxKeys: maxKeysPerAccount(process.env.API_KEYS_MAX_PER_ACCOUNT),
        keysEnabled: keysEnabled(),
    };

    return Response.json(data, { headers: NO_STORE });
};

const KINDS: readonly unknown[] = ['secret', 'publishable'] satisfies KeyKind[];

const isKind = (value: unknown): value is KeyKind => KINDS.includes(value);

/**
 * Creates a key for the signed-in user from the body's `label`, `kind`
 * (`secret` by default, or `publishable`) and, for a publishable key,
 * `allowedOrigins`, and answers with it, once.
 */
export const createKey = async (request: Request): Promise<Response> => {
    const crossOrigin = refuseCrossOrigin(request);

    if (crossOrigin) {
        return crossOrigin;
    }

    const user = await getUser();

    if (!user) {
        return signedOut();
    }

    const read = await readAccountBody(request);

    if (!read.ok) {
        return tooLarge();
    }

    const { body } = read;

    if (typeof body !== 'object' || body === null) {
        return requestInvalidProblem('Send a JSON object with a label.');
    }

    const kind = 'kind' in body ? body.kind : 'secret';

    if (!isKind(kind)) {
        return requestInvalidProblem('Give kind as secret or publishable.', '/kind', NO_STORE);
    }

    const result = await keyService.createOwn(user.id, 'label' in body ? body.label : undefined, {
        kind,
        allowedOrigins: 'allowedOrigins' in body ? body.allowedOrigins : undefined,
    });

    if (result.ok) {
        return issued(result.key);
    }

    return result.reason === 'origins_invalid' ? refuseOrigins(result) : REFUSALS[result.reason]();
};

/**
 * Replaces the origins of one of the signed-in user's publishable keys with
 * the body's `allowedOrigins` and answers with them as stored. Another
 * account's key is "not found"; a secret key takes no origins.
 */
export const setKeyOrigins = async (request: Request, keyId: string): Promise<Response> => {
    const crossOrigin = refuseCrossOrigin(request);

    if (crossOrigin) {
        return crossOrigin;
    }

    const user = await getUser();

    if (!user) {
        return signedOut();
    }

    const read = await readAccountBody(request);

    if (!read.ok) {
        return tooLarge();
    }

    const { body } = read;

    if (typeof body !== 'object' || body === null || !('allowedOrigins' in body)) {
        return requestInvalidProblem(
            'Send a JSON object with allowedOrigins.',
            '/allowedOrigins',
            NO_STORE,
        );
    }

    const result = await keyService.setOwnOrigins(user.id, keyId, body.allowedOrigins);

    if (result.ok) {
        return Response.json({ allowedOrigins: result.origins }, { headers: NO_STORE });
    }

    switch (result.reason) {
        case 'not_found':
            return notFound();
        case 'secret_key':
            return REFUSALS.secret_key_origins();
        case 'origins_invalid':
            return refuseOrigins(result);
    }
};

/** Deletes one of the signed-in user's keys. Another account's is "not found". */
export const deleteKey = async (request: Request, keyId: string): Promise<Response> => {
    const crossOrigin = refuseCrossOrigin(request);

    if (crossOrigin) {
        return crossOrigin;
    }

    const user = await getUser();

    if (!user) {
        return signedOut();
    }

    const result = await keyService.deleteOwn({ userId: user.id, headers: request.headers }, keyId);

    if (result === 'signed_out') {
        return signedOut();
    }

    return result === 'deleted'
        ? new Response(null, { status: 204, headers: NO_STORE })
        : notFound();
};
