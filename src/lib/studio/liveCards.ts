import { asRecord } from '../asRecord.ts';
import type { SlotPin } from '../chat/apisShares.ts';
import {
    freshnessOf,
    isEnded,
    type PinPolicy,
    type ServedCard,
    servedCardOf,
    type SlotFreshness,
} from '../share/servedCard.ts';
import { savedCanvasWidgetsOf, shownCardsOf } from '../chat/canvas.ts';
import type { SavedConversation } from '../chat/history.ts';
import { isLiveStudioShare, type StudioShareKind } from '../chat/shareMode.ts';
import type {
    CardInfo,
    CardRef,
    CardValues,
    FrameRef,
    TextWidget,
    Widget,
} from '../chat/widgets.ts';
import { THIS_VERSION_WITHDRAWN, VERSION_WITHDRAWN, WITHDRAWN_TEXT } from '../search/withdrawn.ts';
import { isOverlap, warningsOf, warningText } from '../search/v2/warnings.ts';
import { shortDateText } from '../sources/updateDates.ts';
import type { LiveCard } from './liveBackend.ts';
import type { Description } from './description.ts';
import { gateOf } from './gate.ts';
import { cardDescription, cardWarnings, heldLabels } from './infoPanel.ts';
import { describedBy, payloadDescription, payloadProvenance } from './payload.ts';
import { revisedValues, reviseWidget } from './widgets.ts';
import type { FactSummary } from './wire.ts';

/**
 * A live Studio share's viewer side: what the share pages hand the browser,
 * and how the browser fills each data card from
 * `GET /api/share/[id]/cards/[cardId]/refresh`.
 *
 * A live share's stored copy holds the numbers its cards showed when it was
 * made. `sharedViewOf` withholds them on the server, so neither the HTML nor
 * the props of `/s/[id]` and `/embed/[id]` carry them. A data card arrives
 * either drawn by the page's own slot read through the card cache (`drawn`) or as a
 * held card, which keeps its id, kind, turn, and `ref` and nothing it
 * showed. `refreshLiveCards` then asks the refresh route for each held
 * card, and `widgetFromLiveCard` draws the answer onto it. Text
 * cards, notes, title overrides, views, layout, and pins are the user's own
 * words and choices and pass through as stored.
 *
 * The module has no database, React, or path-alias dependency, so the share
 * pages, the client hook (`useLiveCards`), and `node --test` all import it.
 */

/** What a share page hands `Studio` or `EmbedView`. `served` names the card
 *  each card the server drew was drawn from (`ServedCard`): the component,
 *  revision and frame its slot served, which its download names, so the file
 *  holds the values the card shows. `undrawn` names the snapshot cards the
 *  server could not draw, which the browser asks the refresh route for. It
 *  is empty for a live share. `pins` names the card and frame the browser
 *  asks the refresh route for, for a held card: for a snapshot, the frame
 *  the share's record pins for each undrawn card, and for a live card of an
 *  embed, the frame the Library's artifact page served for it
 *  (`withEmbedPins` in embedHost), under `pinPolicy`, which says whether a
 *  refused pin draws the slot's current card (`follow`) or shows the card
 *  as moved on (`hold`). The route checks the slot's answer against the
 *  pin, and a snapshot's refused pin shows its error. `drawn` names the live
 *  cards the server drew, each from the card cache. A cached card draws once
 *  dfo-apis confirms it, or for an hour from its read when dfo-apis does not
 *  answer (`cachedCardLoad`). The browser leaves these cards as they are and
 *  does not refresh them. `unreadable` names the live cards the server read
 *  whose slot's card draws nothing, which the canvas shows as failed
 *  (`card_unreadable`) with no read of its own. `lost` names the live
 *  cards whose pinned frame the slot no longer serves under `hold`, which the canvas shows as moved on
 *  (`frame_lost`), also with no read. The browser fills every other data
 *  card of a live share, each from the slot's current card. `slots`
 *  maps each card a slot draws to that slot (from 1), which its refresh and
 *  data URLs carry; a card with none, such as a stored card or every card of
 *  a conversation share made before conversation shares held slots, exports
 *  its own revision. `servedAt` maps
 *  each card of a snapshot to the ISO moment its slot began to show the
 *  data it shows, when dfo-apis' history says. `createdAt` is an ISO
 *  timestamp: the moment the share's text was written. `citeAs` is the
 *  absolute address a card of the share is cited by, which the page reads
 *  from the Library's table (`citableAddressOf` in
 *  src/lib/library/citableAddress.ts). */
export type SharedView = {
    id: string;
    kind: StudioShareKind;
    saved: SavedConversation;
    live: boolean;
    undrawn: string[];
    pins?: Record<string, SlotPin>;
    pinPolicy?: PinPolicy;
    drawn: string[];
    unreadable: string[];
    lost: string[];
    slots: Record<string, number>;
    served: Record<string, ServedCard>;
    servedAt: Record<string, string>;
    createdAt: string;
    citeAs: string;
};

/** A share's view as read from its record, before its page adds the address
 *  it is cited by. */
export type ReadView = Omit<SharedView, 'citeAs'>;

type StoredWidget = SavedConversation['widgets'][number];

/**
 * A data card with everything it showed left out, under `ref`. The kind and
 * the chart's type and orientation stay because they are the card's shape
 * (its footprint on the sheet, its natural view, and the cache key of its
 * load, `heldKey` in src/lib/share/cardLoad.ts), and `ref` because it names
 * what the card draws. A kind other than a chart or a key number is held as
 * a table, as a share made through the SDK holds every slot's card. A stored
 * share and a payload's held card (src/lib/studio/slotCards.ts) are both
 * held here.
 */
export const heldDataCard = (
    widget: { kind: string; id: string; turn: number; chartType?: unknown; horizontal?: unknown },
    ref: CardRef | undefined,
): Exclude<StoredWidget, TextWidget> => {
    const { id, turn } = widget;

    switch (widget.kind) {
        case 'key_number':
            return { kind: 'key_number', id, turn, label: '', value: '', ref };
        case 'chart':
            return {
                kind: 'chart',
                id,
                turn,
                chartType: widget.chartType === 'bar' ? 'bar' : 'line',
                ...(widget.horizontal === true ? { horizontal: true } : {}),
                title: '',
                categories: [],
                series: [],
                ref,
            };
        default:
            return { kind: 'table', id, turn, title: '', columns: [], rows: [], ref };
    }
};

/** A stored canvas with every data card held: no title, value, series, row,
 *  source, or info a card showed when the share was made. */
export const withholdCardData = (saved: SavedConversation): SavedConversation => ({
    ...saved,
    widgets: (saved.widgets ?? []).map((widget) =>
        widget.kind === 'text' ? widget : heldDataCard(widget, widget.ref),
    ),
});

/**
 * A stored Studio share as its page passes it to the client. A snapshot is
 * the stored copy itself. A live share (`isLiveStudioShare`) is the stored
 * copy with its data cards held.
 */
export const sharedViewOf = (row: {
    id: string;
    kind: string;
    mode: string | null;
    data: unknown;
    createdAt: Date;
}): ReadView => {
    const live = isLiveStudioShare(row);
    const saved = row.data as SavedConversation;

    return {
        id: row.id,
        kind: row.kind as StudioShareKind,
        saved: live ? withholdCardData(saved) : saved,
        live,
        undrawn: [],
        drawn: [],
        unreadable: [],
        lost: [],
        slots: {},
        served: {},
        servedAt: {},
        createdAt: row.createdAt.toISOString(),
    };
};

/**
 * One data card of a live share, as the card components see it. `ready`
 * carries the refresh route's card, whose `payload.provenance` names the
 * frame it was drawn on, the revision it was refreshed from, and its
 * warnings, with the slot's frame and its freshness, or `page` for a card
 * the share page drew from its own slot read (`SharedView.drawn`). `error`
 * carries the route's `code`, or one of `LIVE_CLIENT_CODES`, and `retryable`
 * when the back end said asking again might succeed.
 */
export type LiveCardState =
    | { status: 'loading' }
    | {
          status: 'ready';
          outcome: 'current' | 'redrawn';
          card: LiveCard;
          frame: FrameRef | null;
          freshness: SlotFreshness | null;
      }
    | { status: 'ready'; outcome: 'page' }
    | { status: 'error'; code: string; retryable?: boolean };

/** A settled card is every `LiveCardState` but `loading`. */
export type LiveCardOutcome = Exclude<LiveCardState, { status: 'loading' }>;

/** The share whose cards a canvas fills in the browser: its id, whether it
 *  is a snapshot (whose cards the server could not draw are the only ones
 *  filled), the moment it was made, the state of each filled card by widget
 *  id, the reference of each card drawn, by the server or by a fill
 *  (`served`), and `retry`, which asks the refresh route for one failed card
 *  again. */
export type LiveCanvas = {
    shareId: string;
    snapshot: boolean;
    createdAt: string | undefined;
    states: Record<string, LiveCardState>;
    served: Record<string, ServedCard>;
    retry: (cardId: string) => void;
};

/** What a live canvas knows of how current its cards are. */
type CardFreshness = Pick<LiveCanvas, 'states'> & {
    served: Record<string, Pick<ServedCard, 'freshness'>>;
};

type Ended = Extract<SlotFreshness, object>;

/** What one card a canvas fills in the browser is told about itself. Absent
 *  on a text card and on every card a snapshot's page drew. */
export type CardLive = {
    shareId: string;
    snapshot: boolean;
    createdAt: string | undefined;
    state: LiveCardState;
    retry: () => void;
};

export const cardLiveOf = (
    canvas: LiveCanvas | undefined,
    cardId: string,
): CardLive | undefined => {
    const state = canvas?.states[cardId];

    return canvas && state
        ? {
              shareId: canvas.shareId,
              snapshot: canvas.snapshot,
              createdAt: canvas.createdAt,
              state,
              retry: () => canvas.retry(cardId),
          }
        : undefined;
};

/** The reference of a card a fill drew from the refresh route's answer
 *  (`ready`), or null for any other state, or an answer that names no
 *  frame. dfo-apis' slot read gives no share revision. */
export const servedOfFill = (
    share: { id: string; live: boolean },
    cardId: string,
    slot: number | undefined,
    state: LiveCardState,
): ServedCard | null =>
    slot !== undefined && state.status === 'ready' && state.outcome !== 'page'
        ? servedCardOf(
              {
                  shareId: share.id,
                  cardId,
                  slot,
                  mode: share.live ? 'live' : 'snapshot',
                  shareRevision: null,
              },
              state,
          )
        : null;

/** Whether a canvas carries the live note, which takes a live share with at
 *  least one data card on it. */
export const isLiveCanvas = (canvas: LiveCanvas | undefined): canvas is LiveCanvas =>
    canvas !== undefined && !canvas.snapshot && Object.keys(canvas.states).length > 0;

/** How current the slot is that a live canvas draws `cardId` from, or null
 *  when it draws none or the slot's read did not say. A card the page drew
 *  has its freshness in `served`; one the browser filled, in its state. */
export const cardFreshnessOf = (
    { states, served }: CardFreshness,
    cardId: string,
): SlotFreshness | null => {
    const state = states[cardId];

    if (state?.status !== 'ready') {
        return null;
    }

    return (state.outcome === 'page' ? served[cardId]?.freshness : state.freshness) ?? null;
};

/** What a live canvas's one note says for every card it has drawn, when none
 *  is from a slot that is up to date: that they no longer update, with
 *  the date when they share it, or that they may not be the latest. A card the note
 *  does not cover says it on its own face (`faceStaleLine`). A failed card
 *  draws nothing, but may still update, and one still loading may prove current. */
const canvasStaleness = (live: CardFreshness): 'stale' | Ended | null => {
    const shown = Object.keys(live.states)
        .filter((id) => live.states[id].status !== 'error')
        .map((id) => cardFreshnessOf(live, id));

    if (!shown.length || !shown.every((each) => each === 'stale' || isEnded(each))) {
        return null;
    }

    const ended = shown.filter(isEnded);
    const failed = Object.values(live.states).some(({ status }) => status === 'error');

    if (ended.length < shown.length || failed) {
        return 'stale';
    }

    return new Set(ended.map((each) => endedText(each))).size === 1 ? ended[0] : { ended: null };
};

/** Whether no card a live canvas has drawn is from a slot that is up to date. */
export const isStaleCanvas = (live: CardFreshness): boolean => canvasStaleness(live) !== null;

/** Whether the canvas's one note says of `freshness` what the card itself would. */
export const noteCovers = (live: CardFreshness, freshness: SlotFreshness): boolean => {
    const staleness = canvasStaleness(live);

    return isEnded(freshness)
        ? isEnded(staleness) && endedText(staleness) === endedText(freshness)
        : staleness !== null;
};

/** What the live note, a card's face and its More Info say of data from a `stale` slot,
 *  which runs `through` the period given, when it is known. */
export const staleText = (through?: string | null): string =>
    through ? `Data through ${through} · may not be the latest` : 'Data may not be the latest';

/** What the live note, a card's face and its More Info say of data that
 *  nothing updates any more, which runs `through` the period given, when it
 *  is known. The date is the UTC day of its last check for newer data. */
export const endedText = ({ ended }: Ended, through?: string | null): string => {
    const checked = ended ? new Date(ended) : null;

    return [
        through ? `Data through ${through} · no longer updates` : 'No longer updates',
        ...(checked && !Number.isNaN(checked.getTime())
            ? [`last checked ${shortDateText(checked)}`]
            : []),
    ].join(' · ');
};

// What a later version of a live card would do wrong, by the cause dfo-apis refused it for.
const REFUSED_CAUSES: ReadonlyMap<string, string> = new Map([
    ['series_counted_twice', 'count some amounts twice'],
    ['stock_added_over_years', 'add up the same debt or balance year after year'],
    ['share_part_outside', 'divide an amount by a total that does not include it'],
    ['unlike_units', 'put amounts in different units into one figure'],
    ['ratio_added_over_years', 'add up a percentage or another ratio year after year'],
]);

/** What a card says when a later version of its data was refused for `reason`, after the period its
 *  data runs `through`. With `alsoShown` the figures shown have the same fault, which a warning of
 *  theirs states. Null for no `reason` or one this site does not know, when `staleText` says what is
 *  known. */
export const refusedUpdateText = (
    reason: string | null,
    { through, alsoShown }: { through: string | null; alsoShown: boolean },
): string | null => {
    const fault = reason === null ? undefined : REFUSED_CAUSES.get(reason);

    if (!fault) return null;

    const period = through ? `Data through ${through}. ` : '';

    return `${period}These figures are from before an update that was not used, because it would ${alsoShown ? 'also ' : ''}${fault}.`;
};

/**
 * The line a live canvas shows once. It says its data is live, or that it
 * may not be the latest or no longer updates when that is so of every drawn card, how recent
 * it is when `through` is given (`liveDataThrough`: the period every card
 * reaches, or the earliest and latest), and that its titles and notes are as
 * old as the share. The date is the UTC day of `createdAt`, so the server's
 * render and the browser's agree.
 */
export const liveNote = (
    live: CardFreshness & Pick<LiveCanvas, 'createdAt'>,
    through?: string | null,
): string => {
    const written = live.createdAt ? new Date(live.createdAt) : null;
    const current = through ? `Live data through ${through}` : 'Live data';
    const staleness = canvasStaleness(live);
    const stale = isEnded(staleness) ? endedText(staleness, through) : staleText(through);
    const data = staleness ? stale : current;

    return written && !Number.isNaN(written.getTime())
        ? `${data} · titles and notes written ${shortDateText(written)}`
        : data;
};

/** The error codes the browser sets itself. Every other code is the refresh
 *  route's own. */
export const LIVE_CLIENT_CODES = {
    // No response from the site.
    network: 'network_error',
    // A response outside the route's contract.
    invalid: 'refresh_invalid',
    // A non-2xx response that names no code.
    failed: 'refresh_failed',
    // The answer's payload resolves no component of the card's kind.
    unreadable: 'card_unreadable',
    // The frame the page framing the card served is one the slot no longer
    // serves (`SharedView.lost`).
    lost: 'frame_lost',
} as const;

/** What a failed card tells its reader, and whether asking again can help. */
export type LiveCardFailure = { message: string; retry: boolean };

const FAILURE_TRANSIENT: LiveCardFailure = {
    message: 'Current data is temporarily unavailable. Try again later.',
    retry: true,
};
const FAILURE_PERMANENT: LiveCardFailure = {
    message: 'This card can no longer be refreshed.',
    retry: false,
};
const FAILURE_MOVED: LiveCardFailure = {
    message: "This card's data has changed since the page loaded. Reload the page to see it.",
    retry: false,
};

const FAILURE_WITHDRAWN: LiveCardFailure = { message: WITHDRAWN_TEXT, retry: false };
// A snapshot's card keeps its frame, so a corrected version never reaches it.
const FAILURE_FROZEN_WITHDRAWN: LiveCardFailure = {
    message: THIS_VERSION_WITHDRAWN,
    retry: false,
};

// A pinned frame the slot no longer serves: the browser's own code, and
// dfo-apis' refusals of a named read.
const MOVED_CODES: ReadonlySet<string> = new Set([
    LIVE_CLIENT_CODES.lost,
    'frame_not_served',
    'frame_expired',
]);

// A fault of transport, time, or a back end's own health, so the same
// request can succeed later. The site's own codes, the browser's, and dfo-ai's
// `upstream_unavailable` (no answer from dfo-apis, a 5xx, or a refusal it
// marks retryable). A dfo-apis refusal is classed by its own `retryable`
// instead, which the route passes on.
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
    'backend_unreachable',
    'backend_timeout',
    'backend_refused',
    'backend_invalid',
    'refresh_failed',
    LIVE_CLIENT_CODES.network,
    LIVE_CLIENT_CODES.invalid,
    'upstream_unavailable',
]);

/**
 * What a card's error says about asking again. `transient`: the same request
 * can succeed later, because the back end said so (`retryable`) or the code
 * is one of the site's, the browser's, or dfo-ai's transient codes.
 * `moved`: the card was pinned to a frame the slot no longer serves, so a
 * reload of the page, which draws the slot's current card, shows it.
 * `withdrawn`: the card's data was withdrawn, whatever the back end says of
 * a retry.
 * `permanent`: every other refusal, one that names the card itself (its
 * component, frame, or recipe is gone or cannot be redrawn), which the same
 * request meets again.
 */
export type LiveFailureKind = 'transient' | 'moved' | 'withdrawn' | 'permanent';

export const liveFailureKind = ({
    code,
    retryable = false,
}: {
    code: string;
    retryable?: boolean;
}): LiveFailureKind => {
    if (code === VERSION_WITHDRAWN) {
        return 'withdrawn';
    }

    // A back end that says asking again might succeed is believed, whatever
    // its code, and dfo-apis' problem body carries it on every refusal.
    if (retryable || TRANSIENT_CODES.has(code)) {
        return 'transient';
    }

    return MOVED_CODES.has(code) ? 'moved' : 'permanent';
};

const FAILURES: Record<LiveFailureKind, LiveCardFailure> = {
    transient: FAILURE_TRANSIENT,
    moved: FAILURE_MOVED,
    withdrawn: FAILURE_WITHDRAWN,
    permanent: FAILURE_PERMANENT,
};

/** The message for a failed card; `snapshot` is a card of a snapshot share. */
export const liveCardFailure = (
    error: { code: string; retryable?: boolean },
    { snapshot = false }: { snapshot?: boolean } = {},
): LiveCardFailure => {
    const kind = liveFailureKind(error);

    return snapshot && kind === 'withdrawn' ? FAILURE_FROZEN_WITHDRAWN : FAILURES[kind];
};

/** How many refresh requests one canvas has in flight at once. */
export const LIVE_REFRESH_CONCURRENCY = 4;

// The route's own deadline for a refresh is 75 seconds (`REFRESH_DEADLINE_MS`).
const REQUEST_TIMEOUT_MS = 90_000;

export type LiveDeps = {
    fetch: typeof fetch;
};

type ErrorAnswer = Extract<LiveCardOutcome, { status: 'error' }>;

const failure = (code: string): ErrorAnswer => ({ status: 'error', code });

const isLiveCard = (value: unknown): value is LiveCard => {
    const card = asRecord(value);

    return (
        card !== undefined &&
        typeof card['component_id'] === 'string' &&
        Number.isInteger(card['revision']) &&
        asRecord(card['payload']) !== undefined &&
        asRecord(card['fact_summary']) !== undefined
    );
};

// The frame an answer names, or null for none or anything else.
const frameOf = (value: unknown): FrameRef | null => {
    const frame = asRecord(value);
    const specId = frame?.['spec_id'];
    const contentVersion = frame?.['content_version'];

    return typeof specId === 'string' && typeof contentVersion === 'string'
        ? { spec_id: specId, content_version: contentVersion }
        : null;
};

const readAnswer = (ok: boolean, answer: unknown): LiveCardOutcome => {
    const body = asRecord(answer);

    if (!body) {
        return failure(ok ? LIVE_CLIENT_CODES.invalid : LIVE_CLIENT_CODES.failed);
    }

    if (!ok) {
        const { code, retryable } = body;

        return {
            ...failure(typeof code === 'string' && code ? code : LIVE_CLIENT_CODES.failed),
            ...(retryable === true ? { retryable: true } : {}),
        };
    }

    const { status, card, code } = body;

    if ((status === 'current' || status === 'redrawn') && isLiveCard(card)) {
        return {
            status: 'ready',
            outcome: status,
            card,
            frame: frameOf(body['frame']),
            freshness: freshnessOf(body['freshness']),
        };
    }

    if (status === 'error') {
        return {
            ...failure(typeof code === 'string' && code ? code : LIVE_CLIENT_CODES.failed),
            ...(body['retryable'] === true ? { retryable: true } : {}),
        };
    }

    return failure(LIVE_CLIENT_CODES.invalid);
};

/** The refresh route's query that names a pinned live card's `PinPolicy`
 *  (`slotRefreshResponse`): `live` for `follow`, `none` for `hold`. */
export const PIN_POLICY_PARAM = 'fallback';
const PIN_POLICY_VALUES: Record<PinPolicy, string> = { follow: 'live', hold: 'none' };

/** The `PinPolicy` a refresh query's `fallback` value names, or null. */
export const pinPolicyOfQuery = (value: string | null): PinPolicy | null =>
    value === PIN_POLICY_VALUES.follow
        ? 'follow'
        : value === PIN_POLICY_VALUES.hold
          ? 'hold'
          : null;

/** The refresh route for one card, with the slot that draws it when the
 *  page knows one, and the card and frame the card must be drawn on
 *  (`pin`). A pinned card of a live share also names `pinPolicy`, which says
 *  what a pin dfo-apis refuses draws. The route answers 404 without a
 *  slot. */
export const refreshUrl = (
    shareId: string,
    cardId: string,
    slot?: number,
    pin?: SlotPin,
    { pinPolicy = null }: { pinPolicy?: PinPolicy | null } = {},
): string => {
    const query = new URLSearchParams({
        ...(slot === undefined ? {} : { slot: String(slot) }),
        ...(pin
            ? {
                  component_id: pin.card.component_id,
                  revision: String(pin.card.revision),
                  spec_id: pin.frame.spec_id,
                  content_version: pin.frame.content_version,
                  ...(pinPolicy ? { [PIN_POLICY_PARAM]: PIN_POLICY_VALUES[pinPolicy] } : {}),
              }
            : {}),
    }).toString();

    return `/api/share/${encodeURIComponent(shareId)}/cards/${encodeURIComponent(cardId)}/refresh${query ? `?${query}` : ''}`;
};

const askOnce = async (
    { fetch: fetcher }: LiveDeps,
    url: string,
    signal: AbortSignal,
): Promise<LiveCardOutcome> => {
    try {
        // A GET, so the browser's cache revalidates the card with its ETag.
        const response = await fetcher(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });

        return readAnswer(response.ok, await response.json().catch(() => null));
    } catch {
        // No response: the network failed, the request timed out, or the
        // caller aborted (and then discards the answer).
        return failure(LIVE_CLIENT_CODES.network);
    }
};

/**
 * Refresh the named cards of a share, each from the slot `slots` names
 * for it and on the pin `pins` names for it, if any, `LIVE_REFRESH_CONCURRENCY` requests at a time, and report each card through `onSettled` as soon as
 * its own answer arrives. Every failure, and any answer outside the route's
 * contract, is that card's `error` outcome. After `signal` aborts nothing
 * more is reported. Resolves when every card has settled.
 */
export const refreshLiveCards = async (
    deps: LiveDeps,
    {
        shareId,
        cardIds,
        slots = {},
        pins = {},
        pinPolicy = null,
        signal,
        onSettled,
    }: {
        shareId: string;
        cardIds: string[];
        slots?: Record<string, number>;
        pins?: Record<string, SlotPin>;
        // For a live share, what a pinned card's refused pin draws
        // (`refreshUrl`); null for a snapshot.
        pinPolicy?: PinPolicy | null;
        signal: AbortSignal;
        onSettled: (cardId: string, outcome: LiveCardOutcome) => void;
    },
): Promise<void> => {
    const gate = gateOf(LIVE_REFRESH_CONCURRENCY);

    await Promise.all(
        cardIds.map(async (cardId) => {
            const outcome = await gate(() =>
                askOnce(
                    deps,
                    refreshUrl(shareId, cardId, slots[cardId], pins[cardId], { pinPolicy }),
                    signal,
                ),
            );

            if (!signal.aborted) {
                onSettled(cardId, outcome);
            }
        }),
    );
};

/**
 * The Studio stream's fact summary of a card dfo-apis resolved. The card face
 * and its More Info read the stream's summary, which carries an attribution
 * that dfo-apis' closed summary does not. The attribution is built from the
 * envelope's sources, or a described card's description, and the summary's
 * StatVars. The summary's `unit` text is one of the shapes the Studio
 * summary's `unit` takes, so it passes through as dfo-apis gave it.
 */
export const factsOf = (
    {
        component_id,
        revision,
        payload,
        fact_summary: facts,
        period_mode,
        period_start,
        period_end,
        latest_periods,
        period_grain,
    }: LiveCard,
    description: Description | undefined,
): FactSummary => {
    // A described card names its sources in its description; its
    // provenance holds lineage only.
    const sources = description
        ? description.sources.map(({ label }) => label)
        : (payloadProvenance(payload)?.sources ?? []).map(({ name }) => name);
    const indicators = new Set(
        facts.series.map(({ coordinates }) => coordinates['stat_var']).filter(Boolean),
    );

    return {
        component_id,
        revision,
        series: facts.series.map(({ id, label, point_count }) => ({ id, label, point_count })),
        attribution: {
            label: sources.join(', '),
            source_count: sources.length,
            indicator_count: indicators.size,
        },
        window: facts.window,
        ...(period_mode !== undefined && { period_mode }),
        ...(period_start !== undefined && period_end !== undefined && { period_start, period_end }),
        ...(latest_periods !== undefined && { latest_periods }),
        ...(period_grain !== undefined && { period_grain }),
        unit: facts.unit,
    };
};

// The card kind each data component type draws as.
const KIND_OF_TYPE: Record<string, 'key_number' | 'chart' | 'table'> = {
    stat_card: 'key_number',
    line_chart: 'chart',
    bar_chart: 'chart',
    table: 'table',
};

// The held card in the shape of the component its slot serves, which can
// differ from the held shape: a share made through the Presentation API
// holds each slot as a table, since only the slot's card says what it draws,
// and an owner's replace can put another kind of card in a slot.
const shapedFor = (held: Widget, card: LiveCard): Widget => {
    const type = asRecord(card.payload['component'])?.['type'];
    const kind = typeof type === 'string' ? KIND_OF_TYPE[type] : undefined;

    if (!kind || kind === held.kind || held.kind === 'text') {
        return held;
    }

    const { id, ref } = held;
    // A canvas card keeps the turn it was made in.
    const turn = 'turn' in held ? { turn: held.turn as number } : {};

    switch (kind) {
        case 'key_number':
            return { kind, id, ...turn, label: '', value: '', ref };
        case 'chart':
            return {
                kind,
                id,
                ...turn,
                chartType: type === 'bar_chart' ? 'bar' : 'line',
                title: '',
                categories: [],
                series: [],
                ref,
            };
        case 'table':
            return { kind, id, ...turn, title: '', columns: [], rows: [], ref };
    }
};

// The refresh route's card as the `component.revised` frame `reviseWidget`
// applies, with its payload's description as read. The card is a component
// revision without the stream's envelope fields, which `reviseWidget` does
// not read. A card that names no `warnings` says nothing of them, so the held
// card's stay, where a frame that names none has none.
const revisionOf = (held: Widget, card: LiveCard) => {
    const read = payloadDescription(card.payload);

    return {
        read,
        frame: {
            event: 'component.revised' as const,
            seq: 0,
            changed: [],
            component_id: card.component_id,
            revision: card.revision,
            payload: card.payload,
            fact_summary: factsOf(card, describedBy(read)),
            warnings: card.warnings ?? held.info?.warnings,
        },
    };
};

/**
 * A held card drawn from the refresh route's card: title, drawing, values,
 * `ref`, `frame`, `source`, and `info` all come from the answer, through
 * `reviseWidget`, in the shape of the component the answer carries. Null
 * when the answer's payload resolves no component of that kind, which
 * leaves nothing to draw.
 */
export const widgetFromLiveCard = (held: Widget, card: LiveCard): Widget | null => {
    try {
        const { frame, read } = revisionOf(held, card);
        const drawn = reviseWidget(shapedFor(held, card), frame, read);

        return drawn.kind !== 'text' && drawn.data ? drawn : null;
    } catch {
        // A payload or fact summary outside the platform's shape.
        return null;
    }
};

/** The info and values of the card `widgetFromLiveCard` draws from `card`
 *  (`revisedValues`), with no drawing or values table made, for a reader
 *  of what the card states and whether its values make a row. Null when the
 *  answer resolves nothing to draw. */
export const liveCardValuesOf = (
    held: Widget,
    card: LiveCard,
): { info: CardInfo | undefined; values: CardValues } | null => {
    try {
        const { frame, read } = revisionOf(held, card);

        return revisedValues(shapedFor(held, card), frame, read);
    } catch {
        return null;
    }
};

/** What a card says on its face, one sentence each and each once. */
export type FaceText = {
    /** What may make the figure wrong, incomplete or counted twice, shown in full. */
    cautions: string[];
    /** The rest, on one line that shows the first and counts the others. */
    notes: string[];
};

/** What a card says on its face, wherever it is shown: the owner's Studio, a
 *  snapshot, an embed, or a live share. A warning of its version and a caveat
 *  of its description are cautions unless their severity is `info`. A caveat
 *  that repeats a warning (`cardWarnings`) is said once, a caution where either
 *  is, and one that neither gives a severity is a caution. So are a legacy
 *  card's coverage gaps and the label of a served partial or projected period
 *  (`heldLabels`). An overlap comes first. */
export const faceTextOf = (
    info:
        | (Pick<CardInfo, 'leftOut' | 'leftOutCodes' | 'warnings' | 'description'> &
              Partial<Pick<CardInfo, 'held' | 'dataThrough'>>)
        | null
        | undefined,
): FaceText => {
    const description = info && cardDescription(info);
    const warnings = warningsOf(info?.warnings);
    const isNote = (severities: (string | undefined)[]): boolean => {
        const stated = severities.filter((severity) => severity !== undefined);

        return stated.length > 0 && stated.every((severity) => severity === 'info');
    };
    const said = [
        ...(description
            ? description.caveats.map(({ kind, text, severity }) => ({
                  kind,
                  text,
                  note: isNote([
                      severity,
                      ...warnings
                          .filter(({ code }) => code === kind)
                          .map((warning) => warning.severity),
                  ]),
              }))
            : (info?.leftOut ?? []).map((text) => ({ kind: 'coverage_gap', text, note: false }))),
        ...(info ? cardWarnings(info) : []).map((warning) => ({
            kind: warning.code,
            text: warningText(warning),
            note: isNote([warning.severity]),
        })),
    ];
    const texts = (overlaps: boolean) =>
        said
            .filter(({ kind, note }) => !note && isOverlap(kind) === overlaps)
            .map(({ text }) => text);
    const cautions = new Set([
        ...texts(true),
        ...heldLabels(info?.held, info?.dataThrough ?? null),
        ...texts(false),
    ]);
    const notes = new Set(said.filter(({ note }) => note).map(({ text }) => text));

    return {
        cautions: [...cautions],
        notes: [...notes].filter((text) => !cautions.has(text)),
    };
};

/** Every sentence of `faceTextOf`, the cautions first. */
export const faceCaveatsOf = (info: Parameters<typeof faceTextOf>[0]): string[] => {
    const { cautions, notes } = faceTextOf(info);

    return [...cautions, ...notes];
};

/** A data card of a live canvas: every card but the user's text cards and
 *  the agent's notes. */
export const isLiveDataCard = (widget: Widget): boolean => widget.kind !== 'text';

/**
 * The cards of `share` the browser fills from the refresh route: every data
 * card of a live share its page did not draw (`drawn`) or settle
 * (`unreadable`, `lost`), and the snapshot cards its page could not draw
 * (`undrawn`). `drawnIds`, `unreadableIds` and `lostIds` name the live data
 * cards on the canvas the page drew or settled, which the browser reads
 * nothing for. Null when there is nothing to fill: no share, or a snapshot
 * whose page drew every card. A live share with no data card still
 * answers, so its canvas reads as live.
 */
export const cardsToFill = (
    share:
        | {
              id: string;
              live?: boolean;
              undrawn?: string[];
              drawn?: string[];
              unreadable?: string[];
              lost?: string[];
          }
        | undefined,
    widgets: Widget[],
): {
    shareId: string;
    snapshot: boolean;
    cardIds: string[];
    drawnIds: string[];
    unreadableIds: string[];
    lostIds: string[];
} | null => {
    if (!share || (!share.live && !share.undrawn?.length)) {
        return null;
    }

    const data = widgets.filter(isLiveDataCard).map((widget) => widget.id);

    if (!share.live) {
        return {
            shareId: share.id,
            snapshot: true,
            cardIds: data.filter((id) => !!share.undrawn?.includes(id)),
            drawnIds: [],
            unreadableIds: [],
            lostIds: [],
        };
    }

    const drawn = new Set(share.drawn);
    const unreadable = new Set(share.unreadable);
    const lost = new Set(share.lost);

    return {
        shareId: share.id,
        snapshot: false,
        cardIds: data.filter((id) => !drawn.has(id) && !unreadable.has(id) && !lost.has(id)),
        drawnIds: data.filter((id) => drawn.has(id)),
        unreadableIds: data.filter((id) => unreadable.has(id)),
        lostIds: data.filter((id) => lost.has(id)),
    };
};

/** The cards of a shared canvas that draw data: every card the canvas shows
 *  (`savedCanvasWidgetsOf`) other than a text card. The Studio a share page
 *  draws shows its whole canvas, a card share's included, so this takes no
 *  share kind; the embed and the Library page show a card share's first
 *  card alone (`shownCardsOf`). */
export const dataCardsOf = (saved: SavedConversation): Widget[] =>
    savedCanvasWidgetsOf(saved).filter(isLiveDataCard);

/** The cards `/embed/<id>` draws for `view`, the cards the share shows
 *  (`shownCardsOf`). The embed and the text its code carries after the frame
 *  (src/lib/studio/embedFallback.ts) both read them here. */
export const embedCardsOf = (view: Pick<SharedView, 'kind' | 'saved'>): Widget[] =>
    shownCardsOf(view);
