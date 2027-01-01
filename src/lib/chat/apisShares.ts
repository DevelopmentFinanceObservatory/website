import { apisCall } from '../apis/call.ts';
import { apisFirstPartyFetch } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';
import { namedWithdrawal } from '../search/withdrawn.ts';
import { SHARE_CALL_DEADLINE_MS } from '../share/readBudgets.ts';
import { freshnessOf, type SlotFreshness } from '../share/servedCard.ts';
import type { ShareMode } from './shareMode.ts';
import { shareForViewer, type ShareKind } from './sharePrune.ts';
import {
    deleteShareToken,
    fenceShareTokens,
    listShareTokens,
    putShareToken,
    readShareToken,
    recordShareCleanup,
    refreshFence,
    shareTokensFenced,
    unfenceShareTokens,
    type ShareTokenDb,
} from './shareTokens.ts';
import type { CardRef, FrameRef } from './widgets.ts';

/**
 * The website mints each create's `shw_` write token, so a create that failed on the way can be
 * sent again with the same token and body and answer the share the first one made. A signed-in
 * owner's token is kept in `share_token`, and taking a share down needs it. A guest's share keeps
 * no token, so it stays as made.
 *
 * Every failure is a `SharesError` with a machine-readable `code`, and no free text of a refusal
 * leaves this module. No database binding or path-alias dependency, so `node --test` imports it.
 */

export type SharesBackend = {
    base: string;
    fetch: typeof fetch;
    firstPartyFetch?: typeof fetch;
    nameCaller: (headers: Headers) => void;
    signal?: AbortSignal;
};

export class SharesError extends Error {
    readonly code: string;
    readonly status?: number;
    readonly retryable?: boolean;
    readonly retryAfterS?: number;
    readonly causeCode?: string;
    readonly cardIds?: string[];
    readonly beyondCards?: boolean;

    constructor(
        code: string,
        {
            status,
            retryable,
            retryAfterS,
            causeCode,
            cardIds,
            beyondCards,
        }: {
            status?: number;
            retryable?: boolean;
            retryAfterS?: number;
            causeCode?: string;
            cardIds?: string[];
            beyondCards?: boolean;
        } = {},
    ) {
        super(`dfo-apis shares: ${code}`);
        this.name = 'SharesError';
        this.code = code;
        this.status = status;
        this.retryable = retryable ?? (status === undefined ? undefined : false);
        this.retryAfterS = retryAfterS;
        this.causeCode = causeCode;
        this.cardIds = cardIds;
        this.beyondCards = beyondCards;
    }
}

export type RecordSlot = {
    slot: number;
    card: (CardRef & { frame: FrameRef | null }) | null;
};

/** `revision` is the latest one, or null when the reply names none. */
export type ShareRecord = {
    id: string;
    kind: ShareKind;
    mode: ShareMode;
    title: string | null;
    revision: number | null;
    slots: RecordSlot[];
    payload: unknown;
    createdAt: string;
    servedSince?: Partial<Record<number, string>>;
    withdrawnParts?: number[];
};

export type ServedEntry = {
    slot: number;
    card: (CardRef & { frame: FrameRef }) | null;
    firstServedAt: string;
};

/** `frame` is also null for a note. `body`, `frame` and `freshness` are null when dfo-apis
 *  answered 304. */
export type SlotCard = {
    body: Record<string, unknown> | null;
    frame: FrameRef | null;
    freshness: SlotFreshness | null;
    etag: string | null;
    cacheControl: string | null;
};

export type ShareAnswer = {
    query: string;
    parts: { part_index: number; dataset: string; question: string | null; version?: string }[];
};

export type CreateShareBody = {
    kind: ShareKind;
    latest: boolean;
    title: string;
    cards: CardRef[];
    // A search share of a v2 answer names `answer` and no payload.
    payload?: unknown;
    answer?: ShareAnswer;
};

export const SHARE_ID = /^[A-Za-z0-9]{8}$/;

const WRITE_TOKEN_HEADER = 'x-dfo-write-token';
const WRITE_TOKEN_PREFIX = 'shw_';
const WRITE_TOKEN_BYTES = 16;
const KINDS: readonly string[] = ['card', 'canvas', 'search', 'conversation'];
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_TITLE = 300;
// dfo-apis reads each frame's retention as it builds a page, so the first page stays small.
const FIRST_HISTORY_PAGE = 100;
const HISTORY_PAGE = 500;

// The id comes from the viewer's URL, so only an id in dfo-apis' form reaches a path.
const sharePath = (id: string): string => {
    if (!SHARE_ID.test(id)) {
        throw new SharesError('not_found', { status: 404 });
    }

    return `/${id}`;
};

const CARD_POINTER = /^\/payload\/widgets\/(\d+)$/;

const issueCards = (
    issues: unknown,
    sent: unknown,
): { cardIds?: string[]; beyondCards?: boolean } => {
    const widgets = asRecord(asRecord(sent)?.['payload'])?.['widgets'];
    const ids = (Array.isArray(issues) ? issues : []).map((raw): string | null => {
        const { pointer, member } = asRecord(raw) ?? {};
        const place = typeof pointer === 'string' ? CARD_POINTER.exec(pointer)?.[1] : undefined;

        if (place === undefined) return null;
        if (typeof member === 'string') return member;

        const widget = asRecord(Array.isArray(widgets) ? widgets[Number(place)] : null);

        return widget ? String(widget['id']) : null;
    });
    const cardIds = [...new Set(ids.filter((id) => id !== null))];

    return cardIds.length ? { cardIds, beyondCards: ids.includes(null) } : {};
};

const shareRefusal = (status: number, code: unknown, cause: unknown): unknown => {
    if (
        status === 403 &&
        code === 'forbidden' &&
        (cause === 'write_token_invalid' || cause === 'write_token_required')
    )
        return cause;
    if (
        status === 404 &&
        code === 'not_found' &&
        (cause === 'frame_not_served' || cause === 'frame_unavailable')
    )
        return cause;
    if (status === 410 && code === 'version_expired' && cause === 'frame_expired') return cause;
    if (
        status === 400 &&
        code === 'request_invalid' &&
        (cause === 'share_not_convertible' || cause === 'version_required')
    )
        return cause;
    return code;
};

const refusalOf = async (
    res: Response,
    sent: unknown,
    ownerWrite: boolean,
): Promise<SharesError> => {
    const body = namedWithdrawal(asRecord(await res.json().catch(() => null)));
    // /internal answers 503 for a frame that a new draw can replace, which is the share store's
    // retryable 404 `frame_unavailable`.
    const replaceable =
        res.status === 503 &&
        body?.['code'] === 'service_unavailable' &&
        body['cause'] === 'frame_unavailable';
    const status = replaceable ? 404 : res.status;
    const code = replaceable
        ? 'frame_unavailable'
        : shareRefusal(status, body?.['code'], body?.['cause']);
    if (ownerWrite && res.status === 404 && (code === 'not_found' || code === 'share_not_found')) {
        // A missing route answers the same 404, so only the share store's `share_not_found` cause
        // proves that the share is gone.
        const gone = code === 'not_found' && body?.['cause'] === 'share_not_found';
        return new SharesError(gone ? 'share_not_found' : 'backend_refused', { status: 404 });
    }
    const wait = Number(res.headers.get('retry-after'));
    const params = asRecord(body?.['params']);
    const cause = params?.['frame_reason'];

    return new SharesError(typeof code === 'string' && CODE.test(code) ? code : 'backend_refused', {
        status,
        retryable: refusalRetryable(body, status),
        ...(typeof cause === 'string' && CODE.test(cause) ? { causeCode: cause } : {}),
        ...issueCards(params?.['share_issues'], sent),
        ...(Number.isFinite(wait) && wait > 0 ? { retryAfterS: wait } : {}),
    });
};

const send = async (
    backend: SharesBackend,
    path: string,
    init: {
        method?: string;
        body?: unknown;
        token?: string;
        ifNoneMatch?: string | null;
        streamed?: boolean;
    } = {},
): Promise<Response> => {
    const transport = backend.firstPartyFetch ?? apisFirstPartyFetch;
    const headers = new Headers({ accept: 'application/json' });

    if (init.ifNoneMatch) {
        headers.set('if-none-match', init.ifNoneMatch);
    }

    backend.nameCaller(headers);

    if (init.body !== undefined) {
        headers.set('content-type', 'application/json');
    }

    if (init.token) {
        headers.set(WRITE_TOKEN_HEADER, init.token);
    }

    // A deadline per call, so a create's second try starts afresh.
    const streamDeadline = init.streamed ? new AbortController() : null;
    const timer =
        streamDeadline &&
        setTimeout(
            () => streamDeadline.abort(new DOMException('The call timed out.', 'TimeoutError')),
            SHARE_CALL_DEADLINE_MS,
        );
    let res: Response;

    try {
        try {
            res = await apisCall(transport, `${backend.base}/internal/presentation/shares${path}`, {
                method: init.method ?? 'GET',
                headers,
                body: init.body === undefined ? undefined : JSON.stringify(init.body),
                cache: 'no-store',
                redirect: 'manual',
                signal: AbortSignal.any([
                    streamDeadline?.signal ?? AbortSignal.timeout(SHARE_CALL_DEADLINE_MS),
                    ...(backend.signal ? [backend.signal] : []),
                ]),
            });
        } catch (error) {
            throw new SharesError(timedOut(error) ? 'backend_timeout' : 'backend_unreachable', {
                retryable: true,
            });
        }

        if (!res.ok && !(init.ifNoneMatch && res.status === 304)) {
            throw await refusalOf(res, init.body, Boolean(init.token));
        }
    } finally {
        if (timer) {
            clearTimeout(timer);
        }
    }

    return res;
};

const timedOut = (error: unknown): boolean =>
    error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');

const drained = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
        return await read();
    } catch (error) {
        throw new SharesError(timedOut(error) ? 'backend_timeout' : 'backend_unreachable', {
            retryable: true,
        });
    }
};

export const bodyText = (res: Response): Promise<string> => drained(() => res.text());

export const bodyBytes = (res: Response): Promise<ArrayBuffer> => drained(() => res.arrayBuffer());

const json = async (res: Response): Promise<Record<string, unknown>> => {
    const text = await bodyText(res);
    let body: Record<string, unknown> | undefined;

    try {
        body = asRecord(JSON.parse(text));
    } catch {
        // A body that is not JSON, such as a proxy's page, is refused below.
    }

    if (!body) {
        throw new SharesError('backend_invalid');
    }

    return body;
};

const frameOf = (value: unknown): FrameRef | null => {
    const frame = asRecord(value);

    return typeof frame?.['spec_id'] === 'string' && typeof frame['content_version'] === 'string'
        ? { spec_id: frame['spec_id'], content_version: frame['content_version'] }
        : null;
};

const positiveInteger = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;

const slotOf = (raw: unknown): RecordSlot => {
    const value = asRecord(raw);
    const slot = value?.['slot'];

    if (typeof slot !== 'number' || !Number.isSafeInteger(slot) || slot < 1) {
        throw new SharesError('backend_invalid');
    }

    if (value?.['card'] === null) return { slot, card: null };

    const card = asRecord(value?.['card']);
    const revision = card?.['revision'];

    if (
        typeof card?.['component_id'] !== 'string' ||
        typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) ||
        revision < 1
    ) {
        throw new SharesError('backend_invalid');
    }

    const frame = frameOf(card['frame']);
    if (card['frame'] !== null && !frame) {
        throw new SharesError('backend_invalid');
    }

    return { slot, card: { component_id: card['component_id'], revision, frame } };
};

const dateTime = (value: unknown): value is string =>
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) &&
    Number.isFinite(Date.parse(value));

const servedSinceOf = (slots: unknown[], parsed: RecordSlot[]): Partial<Record<number, string>> => {
    const dates: Partial<Record<number, string>> = {};
    const seen = new Set<number>();

    for (const [index, raw] of slots.entries()) {
        const { slot } = parsed[index]!;
        const at = asRecord(raw)?.['served_since'];

        if (seen.has(slot) || (at !== null && !dateTime(at))) {
            throw new SharesError('backend_invalid');
        }

        seen.add(slot);
        if (at !== null) dates[slot] = at;
    }

    return dates;
};

const withdrawnPartsOf = (value: unknown): number[] | undefined => {
    if (value === undefined) return undefined;

    if (
        !Array.isArray(value) ||
        !value.every(
            (part) => typeof part === 'number' && Number.isSafeInteger(part) && part >= 0,
        ) ||
        new Set(value).size !== value.length
    ) {
        throw new SharesError('backend_invalid');
    }

    return value;
};

const servedOf = (raw: unknown): ServedEntry => {
    const value = asRecord(raw);
    const slot = value?.['slot'];
    const firstServedAt = value?.['first_served_at'];

    if (!value || !Number.isSafeInteger(slot) || typeof firstServedAt !== 'string') {
        throw new SharesError('backend_invalid');
    }

    if (value['frame'] === null) {
        return { slot: slot as number, card: null, firstServedAt };
    }

    const frame = frameOf(value['frame']);
    const componentId = value['component_id'];

    if (!frame || typeof componentId !== 'string' || !Number.isSafeInteger(value['revision'])) {
        throw new SharesError('backend_invalid');
    }

    return {
        slot: slot as number,
        card: { component_id: componentId, revision: value['revision'] as number, frame },
        firstServedAt,
    };
};

export const mintWriteToken = (): string =>
    `${WRITE_TOKEN_PREFIX}${Buffer.from(crypto.getRandomValues(new Uint8Array(WRITE_TOKEN_BYTES))).toString('base64url')}`;

// A refusal of the request itself, or a spent allowance, would meet the same answer.
const isRetryableCreate = (error: unknown): boolean =>
    error instanceof SharesError &&
    (error.status === undefined || (error.retryable === true && error.status >= 500));

/** Tries a second time with the same token and body, and dfo-apis then answers the share the
 *  first create made, if it made one. */
export const createShare = async (
    backend: SharesBackend,
    { kind, latest, title, cards, payload, answer }: CreateShareBody,
): Promise<{ id: string; writeToken: string }> => {
    const writeToken = mintWriteToken();
    const request = {
        method: 'POST',
        body: {
            kind,
            latest,
            // Cut by code point, as dfo-apis counts, so no surrogate pair is split.
            title: Array.from(title.trim()).slice(0, MAX_TITLE).join('') || null,
            cards,
            ...(answer ? { answer } : { payload }),
            write_token: writeToken,
        },
    };
    const create = async () => json(await send(backend, '', request));
    const body = await create().catch((error: unknown) => {
        if (isRetryableCreate(error)) {
            return create();
        }

        throw error;
    });
    const { id, write_token: held } = body;

    if (typeof id !== 'string' || !SHARE_ID.test(id) || typeof held !== 'string') {
        throw new SharesError('backend_invalid');
    }

    return { id, writeToken: held };
};

export const readShare = (backend: SharesBackend, id: string): Promise<ShareRecord | null> =>
    readShareRecord(backend, id).catch((error: unknown) => {
        if (
            error instanceof SharesError &&
            error.status === 404 &&
            error.code === 'not_found' &&
            !error.retryable
        ) {
            return null;
        }

        throw error;
    });

export const readShareRecord = async (backend: SharesBackend, id: string): Promise<ShareRecord> => {
    const body = await json(await send(backend, sharePath(id)));
    const { kind, mode, title, slots, payload, created_at: createdAt, revision } = body;

    if (
        body['id'] !== id ||
        typeof kind !== 'string' ||
        !KINDS.includes(kind) ||
        (mode !== 'live' && mode !== 'snapshot') ||
        (title !== null && typeof title !== 'string') ||
        !Array.isArray(slots) ||
        typeof createdAt !== 'string' ||
        !positiveInteger(revision) ||
        !dateTime(createdAt) ||
        !('payload' in body)
    ) {
        throw new SharesError('backend_invalid');
    }

    const recordSlots = slots.map(slotOf);
    const withdrawnParts = withdrawnPartsOf(body['withdrawn_parts']);

    return shareForViewer<ShareRecord>({
        id,
        kind: kind as ShareKind,
        mode,
        title,
        revision,
        slots: recordSlots,
        servedSince: servedSinceOf(slots, recordSlots),
        ...(withdrawnParts !== undefined && { withdrawnParts }),
        payload: payload ?? null,
        createdAt,
    });
};

/** Newest first. dfo-apis records an entry at every write and at each read that serves something
 *  new. */
export const readShareHistory = async (
    backend: SharesBackend,
    id: string,
    before: string | null = null,
): Promise<{ served: ServedEntry[]; next: string | null }> => {
    const query = new URLSearchParams({
        limit: String(before === null ? FIRST_HISTORY_PAGE : HISTORY_PAGE),
        ...(before === null ? {} : { before }),
    });
    const body = await json(await send(backend, `${sharePath(id)}/history?${query}`));
    const next = body['next'] ?? null;

    if (
        body['id'] !== id ||
        !Array.isArray(body['served']) ||
        (next !== null && (typeof next !== 'string' || next === before))
    ) {
        throw new SharesError('backend_invalid');
    }

    return { served: body['served'].map(servedOf), next };
};

/** dfo-apis checks the card and its frame together, so no read names a frame without its card. */
export type SlotPin = { card: CardRef; frame: FrameRef };

export const pinQuery = (pin: SlotPin | null): Record<string, string> =>
    pin
        ? {
              component_id: pin.card.component_id,
              revision: String(pin.card.revision),
              spec_id: pin.frame.spec_id,
              content_version: pin.frame.content_version,
          }
        : {};

/** This read is what has dfo-apis check a live slot for newer data, at most once per 15 minutes.
 *  With `pin`, dfo-apis draws the card on that frame without the check, when the slot has that
 *  card and served it on that frame. Any other pin is 404 `frame_not_served`, and a frame DFO no
 *  longer has is 410 `frame_expired`. */
export const readSlotCard = async (
    backend: SharesBackend,
    id: string,
    slot: number,
    { ifNoneMatch = null, pin = null }: { ifNoneMatch?: string | null; pin?: SlotPin | null } = {},
): Promise<SlotCard> => {
    const query = new URLSearchParams(pinQuery(pin));
    const res = await send(
        backend,
        `${sharePath(id)}/slots/${slot}${query.size ? `?${query}` : ''}`,
        {
            ifNoneMatch,
        },
    );
    const etag = res.headers.get('etag');
    const cacheControl = res.headers.get('cache-control');

    if (res.status === 304) {
        return { body: null, frame: null, freshness: null, etag, cacheControl };
    }

    const body = await json(res);

    const stated = body['freshness'];
    const freshness = freshnessOf(
        stated === 'ended' ? { ended: res.headers.get('x-dfo-checked-at') } : stated,
    );

    return { body, frame: frameOf(body['frame']), freshness, etag, cacheControl };
};

/** With `stream` the call's deadline ends with the headers, so the caller must abort the
 *  backend's `signal` once the body stalls. */
export const readSlotFile = async (
    backend: SharesBackend,
    id: string,
    slot: number,
    {
        format,
        bundle,
        pin = null,
        stream = false,
    }: { format: string; bundle: string; pin?: SlotPin | null; stream?: boolean },
): Promise<Response> =>
    send(
        backend,
        `${sharePath(id)}/slots/${slot}/data?${new URLSearchParams({ format, bundle, ...pinQuery(pin) })}`,
        { streamed: stream },
    );

export const takeDown = (backend: SharesBackend, id: string, token: string): Promise<Response> =>
    send(backend, sharePath(id), { method: 'DELETE', token });

/** A log-based alert matches the log line's first argument, `share_cleanup_recorded`, so that
 *  text stays as it is. */
export const keepForCleanup = async (
    db: ShareTokenDb,
    row: { shareId: string; userId: string; writeToken: string; reason: string },
): Promise<void> => {
    await recordShareCleanup(db, row);
    console.error('share_cleanup_recorded', { share: row.shareId, reason: row.reason });
};

/**
 * A guest's share (`userId` null) keeps no token, so nobody can change or remove it. When the token
 * of a user's share cannot be kept, the new share is deleted and a retryable `token_not_kept` is
 * thrown, so no share is left that its maker cannot manage. When that take-down fails too, the
 * share goes to `share_cleanup` for an operator.
 */
export const createOwnedShare = async (
    { db, backend }: { db: ShareTokenDb; backend: SharesBackend },
    userId: string | null,
    body: CreateShareBody,
): Promise<{ id: string }> => {
    if (userId && (await shareTokensFenced(db, userId))) {
        throw new SharesError('account_deleting', { status: 409 });
    }

    const { id, writeToken } = await createShare(backend, body);

    if (!userId) {
        return { id };
    }

    const kept: unknown = await putShareToken(db, { shareId: id, userId, writeToken }).catch(
        (error: unknown) => error,
    );

    if (kept === true) {
        return { id };
    }

    const removed = await takeDown(backend, id, writeToken)
        .then(() => 'deleted')
        .catch((refusal: unknown) =>
            refusal instanceof SharesError ? refusal.code : String(refusal),
        );

    console.error('share: the write token was not kept, so the share was taken down', {
        share: id,
        removed,
        error:
            kept === false
                ? "another user holds its write token, or the maker's account is going"
                : String(kept),
    });

    if (removed !== 'deleted' && removed !== 'share_not_found') {
        await keepForCleanup(db, { shareId: id, userId, writeToken, reason: removed }).catch(
            (error: unknown) => {
                console.error('share_cleanup_not_recorded', {
                    share: id,
                    reason: removed,
                    error: String(error),
                });
            },
        );
    }

    throw new SharesError('token_not_kept', { retryable: true });
};

const isLostShare = ({ code, status }: SharesError): boolean =>
    (status === 404 && code === 'share_not_found') ||
    (status === 403 && code === 'write_token_invalid') ||
    (status === 403 && code === 'write_token_required');

// A conversation share is always a snapshot, and a search share has no slots to pin.
const SWITCHABLE_KINDS: readonly ShareKind[] = ['canvas', 'card'];

/**
 * `not_found` covers a share that does not exist, one the caller has no token for, and one whose
 * token dfo-apis refuses, so the answer does not reveal which ids are taken. Any other refusal
 * throws, and the stored token stays.
 */
export const ownerShareWrite = async (
    {
        db,
        backend,
        expire,
    }: { db: ShareTokenDb; backend: SharesBackend; expire: (shareId: string) => void },
    { shareId, userId, action }: { shareId: string; userId: string; action: 'snapshot' | 'delete' },
): Promise<'done' | 'not_found' | 'unsupported_kind'> => {
    if (!SHARE_ID.test(shareId)) {
        return 'not_found';
    }

    const token = await readShareToken(db, { shareId, userId });

    if (!token) {
        return 'not_found';
    }

    if (action === 'snapshot') {
        // A missing or hidden viewer record says nothing about the write token, so the token stays.
        const record = await readShare(backend, shareId);
        if (!record) return 'not_found';
        if (!SWITCHABLE_KINDS.includes(record.kind)) return 'unsupported_kind';
    }

    try {
        await send(
            backend,
            action === 'delete' ? sharePath(shareId) : `${sharePath(shareId)}/snapshot`,
            { method: action === 'delete' ? 'DELETE' : 'POST', token },
        );
    } catch (error) {
        if (!(error instanceof SharesError) || !isLostShare(error)) {
            throw error;
        }

        await deleteShareToken(db, { shareId, userId });
        expire(shareId);

        return 'not_found';
    }

    if (action === 'delete') {
        await deleteShareToken(db, { shareId, userId });
    }

    expire(shareId);

    return 'done';
};

/**
 * Runs before the account's deletion. The fence comes first, so a share made meanwhile either
 * stores its token before the list is read or is taken down by its own create. `deleteComponents`
 * runs before any take-down, so a refusal there leaves every share up, and it also takes down the
 * shares whose pages are edited as components, which dfo-apis' share route refuses. A share whose
 * token dfo-apis refuses is kept in `share_cleanup` for an operator to take down with dfo-apis'
 * `datasets-maintenance take-down-share <id>`, and does not block the deletion. Any other failure
 * lifts the fence and throws, and the shares still up keep their tokens, so the deletion can be
 * tried again.
 */
export const takeDownUserShares = async (
    {
        db,
        backend,
        deleteComponents,
    }: { db: ShareTokenDb; backend: SharesBackend; deleteComponents: () => Promise<void> },
    userId: string,
): Promise<void> => {
    let fence = await fenceShareTokens(db, userId);

    try {
        await deleteComponents();

        for (
            let tokens = await listShareTokens(db, userId);
            tokens.length > 0;
            tokens = await listShareTokens(db, userId)
        ) {
            for (const { shareId, writeToken } of tokens) {
                fence = await refreshFence(db, { userId, fence });

                if (fence === null) {
                    throw new Error('another deletion attempt holds the account fence');
                }

                await takeDown(backend, shareId, writeToken).catch(async (error: unknown) => {
                    if (!(error instanceof SharesError && isLostShare(error))) {
                        throw error;
                    }

                    if (error.code !== 'share_not_found') {
                        await keepForCleanup(db, {
                            shareId,
                            userId,
                            writeToken,
                            reason: error.code,
                        });
                    }
                });
                await deleteShareToken(db, { shareId, userId });
            }
        }
    } catch (error) {
        await unfenceShareTokens(db, { userId, fence }).catch((cause: unknown) => {
            console.error('share: the account stays fenced after its deletion stopped', {
                cause: String(cause),
            });
        });

        throw error;
    }
};
