import { apisCall } from '../apis/call.ts';
import { apisFirstPartyFetch } from '../apisAuth.ts';
import { componentPagesEnabled } from '../components/paths.ts';
import { versionsEnabled } from '../search/versionsSetting.ts';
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
 * Share operations use one store. The website authenticates each call to
 * /internal/presentation/shares when versions or components are enabled.
 * During rollback it uses /api/presentation/shares. Both routes require
 * the owner's write token for snapshots and deletion.
 *
 * dfo-apis mints every share id. The website mints each create's `shw_`
 * write token (`mintWriteToken`), so a create that failed on the way can be
 * sent again with the same token and body and answer the share the first
 * one made. A signed-in owner's token is kept in `share_token`
 * (shareTokens.ts) and sent back in `x-dfo-write-token` to switch a live
 * share to snapshot or take a share down. A guest's share keeps no token, so
 * it stays as made. Every call names the browser's caller to dfo-apis
 * (`SharesBackend.nameCaller`), which counts the share allowance by it.
 *
 * Every call has 35 seconds (`SHARE_CALL_DEADLINE_MS`), within any deadline the
 * backend's own `signal` sets. The deadline covers the whole answer, except
 * for a data file read with `stream` (`readSlotFile`), whose body streams on
 * once its headers arrive, within the backend's `signal`. Every failure is a `SharesError` whose `code`
 * is machine-readable: the code of dfo-apis' refusal, or one of
 * `backend_unreachable`, `backend_timeout`, `backend_refused`,
 * `backend_invalid`. No free text of a refusal leaves this module.
 *
 * No database binding or path-alias dependency, so `node --test` imports it.
 */

export type SharesBackend = {
    base: string;
    fetch: typeof fetch;
    /** A fetch that proves the site identity, defaulting to apisFirstPartyFetch. */
    firstPartyFetch?: typeof fetch;
    // Names the browser's caller on headers bound for dfo-apis
    // (`setApisCaller` in src/lib/proxy/caller.ts).
    nameCaller: (headers: Headers) => void;
    signal?: AbortSignal;
};

export class SharesError extends Error {
    readonly code: string;
    readonly status?: number;
    /** Whether asking again can succeed. Absent only from an error that states
     *  neither this nor a status. */
    readonly retryable?: boolean;
    readonly retryAfterS?: number;
    /** The problem body's `cause.code`, such as `expired` on a `frame_unavailable`. */
    readonly causeCode?: string;
    /** The ids of the sent payload's cards a create is refused for, when the
     *  problem body's `issues` point at any. */
    readonly cardIds?: string[];
    /** Whether `issues` also point at something outside those cards. */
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

/** One numbered slot of a share. `card` is null for a slot a replacement
 *  left empty, and its `frame` null when dfo-apis recorded none. */
export type RecordSlot = {
    slot: number;
    card: (CardRef & { frame: FrameRef | null }) | null;
};

/** A share as dfo-apis holds it (`GET /api/presentation/shares/{id}`).
 *  `revision` is the share's latest revision, which each write to the share
 *  mints, or null when the reply names none. */
export type ShareRecord = {
    id: string;
    kind: ShareKind;
    mode: ShareMode;
    title: string | null;
    revision: number | null;
    slots: RecordSlot[];
    payload: unknown;
    createdAt: string;
    /** Snapshot dates by slot, present on private metadata even when none are known. */
    servedSince?: Partial<Record<number, string>>;
    /** Original zero-based positions withheld from a saved Search answer. */
    withdrawnParts?: number[];
};

/** One entry of what a share's slot showed (`GET .../shares/{id}/history`):
 *  the card and frame it began to show at `firstServedAt`, an ISO
 *  timestamp. `card` is null when the slot showed no card. */
export type ServedEntry = {
    slot: number;
    card: (CardRef & { frame: FrameRef }) | null;
    firstServedAt: string;
};

/** A slot's card as dfo-apis drew it on the frame the slot serves, or on
 *  the frame the read named: the component read's body, with `freshness`,
 *  the frame the card is drawn on (the body's `frame`, the identity the
 *  share's history lists, null for a note), its `freshness`, and the reply's
 *  `ETag` and `Cache-Control`. `body`, `frame` and `freshness` are null when
 *  dfo-apis answered 304 to the `If-None-Match` it was sent. */
export type SlotCard = {
    body: Record<string, unknown> | null;
    frame: FrameRef | null;
    freshness: SlotFreshness | null;
    etag: string | null;
    cacheControl: string | null;
};

/** A v2 answer a search share names in place of its payload: dfo-apis
 *  reads each part's dataset and version and writes the payload itself. */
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
// dfo-apis' form of a write token: 16 random bytes as unpadded url-safe
// base64.
const WRITE_TOKEN_BYTES = 16;
const KINDS: readonly string[] = ['card', 'canvas', 'search', 'conversation'];
const CODE = /^[a-z][a-z0-9_]{0,63}$/;
// dfo-apis' bound on a title.
const MAX_TITLE = 300;
// The first page of a share's history, dfo-apis' default, and each later
// page, dfo-apis' largest. dfo-apis reads each frame's retention as it builds
// a page, so the first page stays small: its newest entries usually settle
// every slot within the page deadline.
const FIRST_HISTORY_PAGE = 100;
const HISTORY_PAGE = 500;

const sharePath = (id: string): string => {
    // The id is the viewer's URL segment, so only dfo-apis' own form reaches a path.
    if (!SHARE_ID.test(id)) {
        throw new SharesError('not_found', { status: 404 });
    }

    return `/${id}`;
};

const CARD_POINTER = /^\/payload\/widgets\/(\d+)$/;

// The cards of the `sent` create body that a refusal's `issues` point at: each
// by its `member`, or by its place in the payload when the issue has none.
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

// A protected route can be missing on an older API. Only a refusal from
// the share store proves that the share is gone or its token is invalid.
const shareRefusal = (status: number, code: unknown, cause: unknown): unknown => {
    if (status === 403 && code === 'forbidden' && cause === 'write_token_invalid') return cause;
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
    privateRoute: boolean,
    ownerWrite: boolean,
): Promise<SharesError> => {
    const body = namedWithdrawal(asRecord(await res.json().catch(() => null)));
    const raw = body?.['code'];
    const code = privateRoute ? shareRefusal(res.status, raw, body?.['cause']) : raw;
    if (ownerWrite && res.status === 404 && (code === 'not_found' || code === 'share_not_found')) {
        // A missing route can return the same 404 during rollback. The original
        // owner's repeat DELETE already succeeds with 204 on either service.
        const gone = privateRoute && code === 'not_found' && body?.['cause'] === 'share_not_found';
        return new SharesError(gone ? 'share_not_found' : 'backend_refused', { status: 404 });
    }
    const wait = Number(res.headers.get('retry-after'));
    const params = asRecord(body?.['params']);
    const cause = privateRoute ? params?.['frame_reason'] : asRecord(body?.['cause'])?.['code'];

    return new SharesError(typeof code === 'string' && CODE.test(code) ? code : 'backend_refused', {
        status: res.status,
        retryable: refusalRetryable(body, res.status),
        ...(typeof cause === 'string' && CODE.test(cause) ? { causeCode: cause } : {}),
        ...issueCards(privateRoute ? params?.['share_issues'] : body?.['issues'], sent),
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
        // The deadline ends once a served answer's headers arrive, so its
        // body streams on. A refusal's body is read within it.
        streamed?: boolean;
    } = {},
): Promise<Response> => {
    const privateRoute = protectedShareReadsEnabled();
    const transport = privateRoute
        ? (backend.firstPartyFetch ?? apisFirstPartyFetch)
        : backend.fetch;
    const root = privateRoute ? '/internal/presentation/shares' : '/api/presentation/shares';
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

    // A deadline per call, so a create's second try starts afresh. A streamed
    // call's deadline is a timer cleared once the answer is in hand.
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
            res = await apisCall(transport, `${backend.base}${root}${path}`, {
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

        // A 304 answers a request that sent `If-None-Match`.
        if (!res.ok && !(init.ifNoneMatch && res.status === 304)) {
            throw await refusalOf(res, init.body, privateRoute, Boolean(init.token));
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

// An answer's body as `read` gives it. A body that stops arriving, at the
// call's deadline or when the connection drops, is `backend_timeout` or
// `backend_unreachable`, as a call with no answer is.
const drained = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
        return await read();
    } catch (error) {
        throw new SharesError(timedOut(error) ? 'backend_timeout' : 'backend_unreachable', {
            retryable: true,
        });
    }
};

/** The text of an answer's body, which fails as a call with no answer does
 *  when the body stops arriving. */
export const bodyText = (res: Response): Promise<string> => drained(() => res.text());

/** The bytes of an answer's body, which fail as `bodyText` does. */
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

const slotOf = (raw: unknown, protectedRead: boolean): RecordSlot => {
    const value = asRecord(raw);
    const slot = value?.['slot'];

    if (typeof slot !== 'number' || !Number.isSafeInteger(slot) || (protectedRead && slot < 1)) {
        throw new SharesError('backend_invalid');
    }

    if (value?.['card'] === null) return { slot, card: null };

    const card = asRecord(value?.['card']);
    const revision = card?.['revision'];

    if (
        typeof card?.['component_id'] !== 'string' ||
        typeof revision !== 'number' ||
        !Number.isSafeInteger(revision) ||
        (protectedRead && revision < 1)
    ) {
        throw new SharesError('backend_invalid');
    }

    const frame = frameOf(card['frame']);
    if (protectedRead && card['frame'] !== null && !frame) {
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

/** A new `shw_` write token in dfo-apis' form. */
export const mintWriteToken = (): string =>
    `${WRITE_TOKEN_PREFIX}${Buffer.from(crypto.getRandomValues(new Uint8Array(WRITE_TOKEN_BYTES))).toString('base64url')}`;

// A create worth sending again: no answer, or a server fault a retry can
// outlive. A refusal of the request itself, and a spent allowance, would
// meet the same answer.
const isRetryableCreate = (error: unknown): boolean =>
    error instanceof SharesError &&
    (error.status === undefined || (error.retryable === true && error.status >= 500));

/** Make a share under a write token minted here. A create that fails in a
 *  way a second try can outlive is sent once more, with the same token and
 *  body, which dfo-apis answers with the share the first create made if it
 *  made one. Returns the share's id and the write token dfo-apis answers. */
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
            // A body with `answer` sends no `payload`.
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
    // The reply's token is the one dfo-apis holds, which is the one sent here.
    const { id, write_token: held } = body;

    if (typeof id !== 'string' || !SHARE_ID.test(id) || typeof held !== 'string') {
        throw new SharesError('backend_invalid');
    }

    return { id, writeToken: held };
};

/** Whether the website uses authenticated operations on the share store. */
export const protectedShareReadsEnabled = (): boolean =>
    versionsEnabled() || componentPagesEnabled();

/** A share, or null when no visible share has this id. */
export const readShare = (backend: SharesBackend, id: string): Promise<ShareRecord | null> => {
    const protectedRead = protectedShareReadsEnabled();

    return readRecord(backend, id, protectedRead).catch((error: unknown) => {
        if (
            error instanceof SharesError &&
            error.status === 404 &&
            (!protectedRead || (error.code === 'not_found' && !error.retryable))
        ) {
            return null;
        }

        throw error;
    });
};

/** Read a viewer's share from the private metadata route, or the legacy mirror during rollback. */
export const readShareRecord = (backend: SharesBackend, id: string): Promise<ShareRecord> =>
    readRecord(backend, id, protectedShareReadsEnabled());

const readRecord = async (
    backend: SharesBackend,
    id: string,
    protectedRead: boolean,
): Promise<ShareRecord> => {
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
        (protectedRead &&
            (!positiveInteger(revision) || !dateTime(createdAt) || !('payload' in body)))
    ) {
        throw new SharesError('backend_invalid');
    }

    const recordSlots = slots.map((slot) => slotOf(slot, protectedRead));
    const withdrawnParts = protectedRead ? withdrawnPartsOf(body['withdrawn_parts']) : undefined;

    return shareForViewer<ShareRecord>({
        id,
        kind: kind as ShareKind,
        mode,
        title,
        revision: positiveInteger(revision) ? revision : null,
        slots: recordSlots,
        ...(protectedRead && { servedSince: servedSinceOf(slots, recordSlots) }),
        ...(withdrawnParts !== undefined && { withdrawnParts }),
        payload: payload ?? null,
        createdAt,
    });
};

/** One page of what each slot of a share showed, newest first, an entry
 *  each time it changed: the page after `before` (500 entries at most), or
 *  the newest page (100) when `before` is null. `next` is the cursor of the page after this one, or
 *  null at the end of the history. dfo-apis records an entry at every write
 *  and at each read that serves something new. */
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

    // A cursor that names the page just read would read it again.
    if (
        body['id'] !== id ||
        !Array.isArray(body['served']) ||
        (next !== null && (typeof next !== 'string' || next === before))
    ) {
        throw new SharesError('backend_invalid');
    }

    return { served: body['served'].map(servedOf), next };
};

/** A named read of a slot: the card the reader drew and the frame it was
 *  drawn on, which dfo-apis checks together. One value holds both, so no
 *  read names a frame without its card. */
export type SlotPin = { card: CardRef; frame: FrameRef };

/** A slot route's query naming `pin`: `component_id` and `revision` beside
 *  `spec_id` and `content_version`, as dfo-apis takes them together. */
export const pinQuery = (pin: SlotPin | null): Record<string, string> =>
    pin
        ? {
              component_id: pin.card.component_id,
              revision: String(pin.card.revision),
              spec_id: pin.frame.spec_id,
              content_version: pin.frame.content_version,
          }
        : {};

/** Slot `slot` (from 1) of a share: its card drawn on the frame the slot
 *  serves. Reading it is what has dfo-apis check a live slot for newer data,
 *  at most once per 15 minutes, and record the frame in the share's history.
 *  With `pin`, dfo-apis draws the card on the pinned frame without the
 *  check, when the slot holds the pinned card and served it on that frame.
 *  Any other pin is 404 `frame_not_served`, and a frame DFO no longer holds
 *  is 410 `frame_expired`. `ifNoneMatch` goes to dfo-apis as it came. */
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

/** The rows behind slot `slot`'s card on the frame the slot serves, or on
 *  `pin` as `readSlotCard` names one, as a file. dfo-apis' slot data route
 *  takes the same `format` and `bundle` as the component export (a bundle is
 *  refused for JSON) and refuses a value it cannot write with 400, so both
 *  go through as given. The call's deadline covers the whole body, unless
 *  `stream` is set: the deadline then ends with the headers, and the body
 *  streams on, bounded only by the backend's `signal`, which the caller
 *  aborts once the body stalls (`slotDataResponse`). */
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

/** Take down the share `id` with its write token. */
export const takeDown = (backend: SharesBackend, id: string, token: string): Promise<Response> =>
    send(backend, sharePath(id), { method: 'DELETE', token });

/** Keep a share its take-down could not remove in `share_cleanup`, for an
 *  operator. The log line is the alert hook. A log-based alert matches its
 *  first argument, `share_cleanup_recorded`, so that text stays as it is. */
export const keepForCleanup = async (
    db: ShareTokenDb,
    row: { shareId: string; userId: string; writeToken: string; reason: string },
): Promise<void> => {
    await recordShareCleanup(db, row);
    console.error('share_cleanup_recorded', { share: row.shareId, reason: row.reason });
};

/**
 * Make a share and keep its write token for `userId`, the signed-in maker.
 * A guest's share (`userId` null) keeps no token, so nobody can change or
 * remove it. An account being deleted, or gone, makes no share: it gets
 * `account_deleting`, which a second try meets again, and dfo-apis is not
 * called. When the token cannot be kept, because the write fails,
 * another user's row holds the id, or the maker's account is being deleted,
 * the new share is deleted with it and a retryable `token_not_kept` is
 * thrown, so no share is left that its maker cannot manage. When that
 * take-down fails too, the share and its token go to `share_cleanup` for an
 * operator, and when that write fails as well, the share id is logged at
 * error level as `share_cleanup_not_recorded`. A second try makes a share
 * under a new id.
 */
export const createOwnedShare = async (
    { db, backend }: { db: ShareTokenDb; backend: SharesBackend },
    userId: string | null,
    body: CreateShareBody,
): Promise<{ id: string }> => {
    // The fenced token insert below still guards a deletion that starts
    // after this read.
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

// The refusals that say the share is gone or its token grants nothing.
const isLostShare = ({ code, status }: SharesError): boolean =>
    (status === 404 && code === 'share_not_found') ||
    (status === 403 && code === 'write_token_invalid') ||
    (status === 401 && code === 'write_token_required');

// The kinds a switch to snapshot applies to. A conversation share is always
// a snapshot, and a search share has no slots for dfo-apis to pin.
const SWITCHABLE_KINDS: readonly ShareKind[] = ['canvas', 'card'];

/**
 * A signed-in owner's write to their own share: `snapshot` turns a live
 * canvas or card share into a snapshot under the same URLs, `delete` takes
 * it down and drops the token. `not_found` covers a share that does not
 * exist, one the caller holds no token for, and one whose token dfo-apis
 * refuses (`not_found`, `write_token_*`), so the answer does not reveal
 * which ids are taken. The stored token is dropped only in those cases.
 * `unsupported_kind` answers a switch of a search or conversation share.
 * Any other refusal throws with its code, and the token stays. A write that
 * is `done` calls `expire` with the share's id, so the site's caches of the
 * share read dfo-apis again.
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
        // A missing or hidden viewer record says nothing about the owner's write token.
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
 * Take down every share `userId` keeps a write token for, before their
 * account is deleted, dropping each token once its share is gone. First the
 * attempt fences the account (`fenceShareTokens`), so a share made
 * meanwhile either stores its token before the list is read or is taken
 * down by its own create. `deleteComponents` runs next, before any
 * take-down, so a refusal there leaves every share up. It also takes down
 * the shares whose pages are edited as components, which dfo-apis' share
 * route alone refuses with `edit_conflict`. The attempt sets its fence
 * afresh before each take-down, so the fence does not lapse however long
 * the list is, and stops when another attempt has replaced it. Once the
 * list is done it reads the list again, until it comes back empty. A share
 * dfo-apis no longer has (`not_found`) counts as taken down. A share whose
 * token dfo-apis refuses (`write_token_*`) is kept in `share_cleanup` with
 * that token and logged, for an operator to take down with dfo-apis'
 * `datasets-maintenance take-down-share <id>`, and does not block the
 * deletion. Any other failure lifts the attempt's own fence and throws, and
 * the shares not yet taken down keep their tokens, so the account can be
 * deleted again later and no share is left without one.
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
