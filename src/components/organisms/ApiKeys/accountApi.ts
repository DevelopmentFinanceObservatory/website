import type { ApiKeysData, KeyIssued, KeyRemoved, OriginsSaved } from './state';

import type { KeyKind } from '@/lib/auth/keyTag';

/**
 * The account panel's calls to /api/account/api-keys. Each answers with its
 * result or `{ error }`, the message to show: a refusal's `detail`, or the
 * call's own fallback when the network fails or the answer is not one.
 */

const BASE = '/api/account/api-keys';

const SAME_ORIGIN = { cache: 'no-store', credentials: 'same-origin' } as const;

type Reply = { ok: boolean; body: unknown };

const send = async (url: string, init: RequestInit = {}): Promise<Reply | null> => {
    try {
        const response = await fetch(url, {
            ...SAME_ORIGIN,
            ...init,
            headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
        });
        const body: unknown = await response.json().catch(() => null);

        return { ok: response.ok, body };
    } catch {
        return null;
    }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

// The message of a refusal (a problem document), else the fallback.
const refusal = (reply: Reply | null, fallback: string): string =>
    reply && isRecord(reply.body) && typeof reply.body.detail === 'string'
        ? reply.body.detail
        : fallback;

/** The signed-in user's keys. */
export const listKeys = async (): Promise<ApiKeysData | { error: string }> => {
    const reply = await send(BASE);

    // The route answers with `ApiKeysData`, so the parsed body is that shape.
    return reply?.ok && isRecord(reply.body)
        ? (reply.body as ApiKeysData)
        : { error: refusal(reply, 'Your keys could not be loaded. Try again.') };
};

const issued = (reply: Reply | null, fallback: string): KeyIssued =>
    reply?.ok && isRecord(reply.body) && typeof reply.body.key === 'string'
        ? { key: reply.body.key }
        : { error: refusal(reply, fallback) };

/** What kind of key to make, and the origins a publishable key is honoured from. */
export type NewKey = { label: string; kind: KeyKind; allowedOrigins: string[] };

/** Makes a key. */
export const createKey = async ({ label, kind, allowedOrigins }: NewKey): Promise<KeyIssued> =>
    issued(
        await send(BASE, {
            method: 'POST',
            body: JSON.stringify(
                kind === 'publishable' ? { label, kind, allowedOrigins } : { label, kind },
            ),
        }),
        'The key was not created. Try again.',
    );

/** Replaces a publishable key's origins. */
export const setOrigins = async (keyId: string, origins: string[]): Promise<OriginsSaved> => {
    const reply = await send(`${BASE}/${encodeURIComponent(keyId)}/origins`, {
        method: 'PUT',
        body: JSON.stringify({ allowedOrigins: origins }),
    });
    const stored = reply?.ok && isRecord(reply.body) ? reply.body.allowedOrigins : undefined;

    return Array.isArray(stored) && stored.every((origin) => typeof origin === 'string')
        ? { origins: stored }
        : { error: refusal(reply, 'The origins were not saved. Try again.') };
};

/** Deletes a key. */
export const deleteKey = async (keyId: string): Promise<KeyRemoved> => {
    const reply = await send(`${BASE}/${encodeURIComponent(keyId)}`, { method: 'DELETE' });

    return { error: reply?.ok ? null : refusal(reply, 'The key was not deleted. Try again.') };
};
