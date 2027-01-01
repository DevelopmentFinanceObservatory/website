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
 * A live Studio share's viewer side. A live share's stored copy has the numbers its cards showed
 * when it was made, and `sharedViewOf` withholds them on the server, so neither the HTML nor the
 * props of `/s/[id]` and `/embed/[id]` contain them. The browser asks the refresh route for each
 * held card. Text cards, notes, titles, views, layout and pins are the user's words and choices and
 * pass through as stored.
 *
 * No database, React, or path-alias dependency, so `node --test` can import it.
 */

/**
 * What a share page hands `Studio` or `EmbedView`.
 *
 * - `served`: the component, revision and frame each card the server drew was drawn from, which its
 *   download names, so the file has the values the card shows.
 * - `undrawn`: the snapshot cards the server could not draw, which the browser asks for. Empty for
 *   a live share.
 * - `pins`: the card and frame the browser asks the refresh route for. A snapshot's refused pin
 *   shows its error, and a live card's follows `pinPolicy`: draw the slot's current card (`follow`)
 *   or show the card as moved on (`hold`).
 * - `drawn`: the live cards the server drew, which the browser does not refresh.
 * - `unreadable`: the live cards whose slot's card draws nothing, shown as failed with no read.
 * - `lost`: under `hold`, the live cards whose pinned frame the slot no longer serves, also with no
 *   read.
 * - `slots`: each card's slot, from 1. A card with none exports its stored revision.
 * - `servedAt`: when a snapshot card's slot began to show its data, where dfo-apis' history says.
 * - `createdAt`: when the share's text was written.
 * - `citeAs`: the absolute address a card of the share is cited by.
 */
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

export type ReadView = Omit<SharedView, 'citeAs'>;

type StoredWidget = SavedConversation['widgets'][number];

/**
 * A data card with everything it showed left out. The kind and the chart's type and orientation
 * stay because they are the card's shape: its footprint, its natural view and the cache key of its
 * load (`heldKey`). A kind other than a chart or a key number is held as a table, as a share made
 * through the SDK holds every slot's card.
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

export const withholdCardData = (saved: SavedConversation): SavedConversation => ({
    ...saved,
    widgets: (saved.widgets ?? []).map((widget) =>
        widget.kind === 'text' ? widget : heldDataCard(widget, widget.ref),
    ),
});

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

/** `freshness` is missing for a card the share page drew (`page`); its `served` entry has it. */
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

export type LiveCardOutcome = Exclude<LiveCardState, { status: 'loading' }>;

export type LiveCanvas = {
    shareId: string;
    snapshot: boolean;
    createdAt: string | undefined;
    states: Record<string, LiveCardState>;
    served: Record<string, ServedCard>;
    retry: (cardId: string) => void;
};

type CardFreshness = Pick<LiveCanvas, 'states'> & {
    served: Record<string, Pick<ServedCard, 'freshness'>>;
};

type Ended = Extract<SlotFreshness, object>;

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

export const isLiveCanvas = (canvas: LiveCanvas | undefined): canvas is LiveCanvas =>
    canvas !== undefined && !canvas.snapshot && Object.keys(canvas.states).length > 0;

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

/** The one note for every drawn card, when none is from a slot that is up to date. A failed card
 *  draws nothing but may still update, and one still loading may prove current. */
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

export const isStaleCanvas = (live: CardFreshness): boolean => canvasStaleness(live) !== null;

export const noteCovers = (live: CardFreshness, freshness: SlotFreshness): boolean => {
    const staleness = canvasStaleness(live);

    return isEnded(freshness)
        ? isEnded(staleness) && endedText(staleness) === endedText(freshness)
        : staleness !== null;
};

export const staleText = (through?: string | null): string =>
    through ? `Data through ${through} · may not be the latest` : 'Data may not be the latest';

export const endedText = ({ ended }: Ended, through?: string | null): string => {
    const checked = ended ? new Date(ended) : null;

    return [
        through ? `Data through ${through} · no longer updates` : 'No longer updates',
        ...(checked && !Number.isNaN(checked.getTime())
            ? [`last checked ${shortDateText(checked)}`]
            : []),
    ].join(' · ');
};

const REFUSED_CAUSES: ReadonlyMap<string, string> = new Map([
    ['series_counted_twice', 'count some amounts twice'],
    ['stock_added_over_years', 'add up the same debt or balance year after year'],
    ['share_part_outside', 'divide an amount by a total that does not include it'],
    ['unlike_units', 'put amounts in different units into one figure'],
    ['ratio_added_over_years', 'add up a percentage or another ratio year after year'],
]);

/** With `alsoShown` the figures shown have the same fault, which one of their warnings states. Null
 *  for no `reason` or one this site does not know. */
export const refusedUpdateText = (
    reason: string | null,
    { through, alsoShown }: { through: string | null; alsoShown: boolean },
): string | null => {
    const fault = reason === null ? undefined : REFUSED_CAUSES.get(reason);

    if (!fault) return null;

    const period = through ? `Data through ${through}. ` : '';

    return `${period}These figures are from before an update that was not used, because it would ${alsoShown ? 'also ' : ''}${fault}.`;
};

/** The date is the UTC day of `createdAt`, so the server's render and the browser's agree. */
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

export const LIVE_CLIENT_CODES = {
    network: 'network_error',
    invalid: 'refresh_invalid',
    failed: 'refresh_failed',
    unreadable: 'card_unreadable',
    lost: 'frame_lost',
} as const;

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

// The slot no longer serves the pinned frame.
const MOVED_CODES: ReadonlySet<string> = new Set([
    LIVE_CLIENT_CODES.lost,
    'frame_not_served',
    'frame_expired',
]);

// The same request can succeed later. A dfo-apis refusal is classed by its `retryable` instead,
// which the route passes on.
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
 * `moved`: the card was pinned to a frame the slot no longer serves, so a reload of the page shows
 * the current card. `withdrawn`: the card's data was withdrawn, whatever the back end says of a
 * retry. `permanent`: every other refusal, which the same request meets again.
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

export const liveCardFailure = (
    error: { code: string; retryable?: boolean },
    { snapshot = false }: { snapshot?: boolean } = {},
): LiveCardFailure => {
    const kind = liveFailureKind(error);

    return snapshot && kind === 'withdrawn' ? FAILURE_FROZEN_WITHDRAWN : FAILURES[kind];
};

export const LIVE_REFRESH_CONCURRENCY = 4;

// The route's deadline for a refresh is 75 seconds (`REFRESH_DEADLINE_MS`).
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

/** `live` for `follow`, `none` for `hold`. */
export const PIN_POLICY_PARAM = 'fallback';
const PIN_POLICY_VALUES: Record<PinPolicy, string> = { follow: 'live', hold: 'none' };

export const pinPolicyOfQuery = (value: string | null): PinPolicy | null =>
    value === PIN_POLICY_VALUES.follow
        ? 'follow'
        : value === PIN_POLICY_VALUES.hold
          ? 'hold'
          : null;

/** The route answers 404 without a slot. */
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
        const response = await fetcher(url, {
            signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });

        return readAnswer(response.ok, await response.json().catch(() => null));
    } catch {
        return failure(LIVE_CLIENT_CODES.network);
    }
};

/** Every failure is that card's `error` outcome. After `signal` aborts nothing more is reported. */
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

/** The card face reads an attribution that dfo-apis' closed summary lacks, so it is built here. */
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

const KIND_OF_TYPE: Record<string, 'key_number' | 'chart' | 'table'> = {
    stat_card: 'key_number',
    line_chart: 'chart',
    bar_chart: 'chart',
    table: 'table',
};

// The slot's component can differ from the held shape: a share made through the Presentation API
// holds each slot as a table, and an owner's replace can put another kind of card in a slot.
const shapedFor = (held: Widget, card: LiveCard): Widget => {
    const type = asRecord(card.payload['component'])?.['type'];
    const kind = typeof type === 'string' ? KIND_OF_TYPE[type] : undefined;

    if (!kind || kind === held.kind || held.kind === 'text') {
        return held;
    }

    const { id, ref } = held;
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

// A card that names no `warnings` says nothing of them, so the held card's stay, where a stream
// frame that names none has none.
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

export const widgetFromLiveCard = (held: Widget, card: LiveCard): Widget | null => {
    try {
        const { frame, read } = revisionOf(held, card);
        const drawn = reviseWidget(shapedFor(held, card), frame, read);

        return drawn.kind !== 'text' && drawn.data ? drawn : null;
    } catch {
        return null;
    }
};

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

export type FaceText = {
    /** What may make the figure wrong, incomplete or counted twice, shown in full. */
    cautions: string[];
    notes: string[];
};

/** A warning of the card's version and a caveat of its description are cautions unless their
 *  severity is `info`, and one with no severity is a caution. A caveat that repeats a warning is
 *  said once, as a caution where either is. A legacy card's coverage gaps and the label of a
 *  partial or projected period are cautions too. An overlap comes first. */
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

export const faceCaveatsOf = (info: Parameters<typeof faceTextOf>[0]): string[] => {
    const { cautions, notes } = faceTextOf(info);

    return [...cautions, ...notes];
};

export const isLiveDataCard = (widget: Widget): boolean => widget.kind !== 'text';

/**
 * `drawnIds`, `unreadableIds` and `lostIds` are the live cards the page drew or settled, which the
 * browser does not read. A live share with no data card still answers, so its canvas reads as live.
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

/** The Studio a share page draws shows its whole canvas, a card share's included. The embed and the
 *  Library page show a card share's first card alone (`shownCardsOf`). */
export const dataCardsOf = (saved: SavedConversation): Widget[] =>
    savedCanvasWidgetsOf(saved).filter(isLiveDataCard);

/** The embed and the text its code has after the frame both read its cards here. */
export const embedCardsOf = (view: Pick<SharedView, 'kind' | 'saved'>): Widget[] =>
    shownCardsOf(view);
