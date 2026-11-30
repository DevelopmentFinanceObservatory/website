/**
 * `GET /api/share/<id>/embed-fallback`: the text the Share dialog puts after
 * a share's embed frame (src/lib/studio/embedSnippet.ts), from the cards
 * `/embed/<id>` draws (`embedCardsOf`).
 *
 * A snapshot card share gets its card's lead sentence and source line, then
 * links to its page ("Data and sources") and to its CSV, pinned to the card
 * and frame its record names. A live card share's lead would state one
 * frame's values under a frame that moves on, so it gets the source line,
 * then "Latest data" and the slot's current CSV. A canvas or conversation
 * share gets one source line for all its cards and the page link alone,
 * since one sentence cannot stand for a canvas. A card with no rows has no
 * CSV link, and a card share whose card discloses nothing, such as a note,
 * gets no text.
 *
 * Only the cards the embed draws are read, each through the loader's cache
 * (`cachedCardValues`), with no drawing or values table made: a snapshot's
 * on the frame its record pins, so a read of another frame states nothing,
 * and a live share's under `live`. The reads share one deadline, longer
 * than a page's, since the dialog shows the bare frame meanwhile. A card
 * whose read throws a fault of its own is logged as
 * `embed_fallback_failed` and counts as unavailable, as does a card whose
 * read is refused for good (`refused`, such as dfo-apis' 410 for a frame it
 * does not hold), whose facts are unknown. A note or a card with no rows
 * has nothing to state and counts as settled. A source line names every
 * publisher or none: while a card the embed draws is unavailable, the answer
 * has no source line and `complete` is false, and the dialog asks again.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { readShare, SHARE_ID, SharesError, type ShareRecord } from '../chat/apisShares.ts';
import { sharesReadFailure } from '../chat/shareRefusal.ts';
import { missingProblem } from '../proxy/problem.ts';
import type { CardInfo, CardValues, Widget } from '../chat/widgets.ts';
import { type CardStatement, cardStatementOf, hasRows, sourceLineOf } from '../share/cardFacts.ts';
import {
    cachedCardValues,
    type FailedLoad,
    isReadFailure,
    loadCards,
    type SlotTarget,
    slotTargetOf,
    type ValuesLoad,
} from '../share/cardLoad.ts';
import { CARD_READ_DEADLINE_MS } from '../share/readBudgets.ts';
import { licenceOf } from '../structuredData.ts';
import type { EmbedFallback } from './embedSnippet.ts';
import { embedCardsOf, isLiveDataCard } from './liveCards.ts';
import { shareCsvHref, sharePath } from './shareData.ts';
import { readRecordView, type SlotDeps } from './slotCards.ts';

// How long the route waits for the cards' reads, and how long after the
// batch starts a live share's late read may run on to fill the cache, the
// longest a shared card read runs.
const FALLBACK_DEADLINE_MS = 8_000;
const FILL_DEADLINE_MS = CARD_READ_DEADLINE_MS;

/** What the fallback knows of one card the embed draws: what its info
 *  states (`CardStatement`) and whether its values make a row, with the slot
 *  it reads (null for a stored card); nothing to state, as for a note or a
 *  card with no data; or what it does not have, from a read that failed, ran
 *  late or was refused. A slot card's drawing and values table are never
 *  made here (`cachedCardValues`). */
export type EmbedCard =
    | { state: 'drawn'; text: CardStatement; rows: boolean; target: SlotTarget | null }
    | { state: 'settled' }
    | { state: 'unavailable'; target: SlotTarget | null; refused?: true };

const SETTLED: EmbedCard = { state: 'settled' };

export type EmbedFallbackDeps = SlotDeps & {
    waitUntil?: (pending: Promise<unknown>) => void;
};

// The slot `widget` reads in `view`, or null for a card with none.
const targetOf = (
    record: ShareRecord,
    slots: Readonly<Record<string, number>>,
    widget: Widget,
): SlotTarget | null => {
    const slot = slots[widget.id];

    return slot === undefined ? null : slotTargetOf(record, slot);
};

// What a card with `info` and `values` states, or null. A card whose info
// or values cannot be read is logged and states nothing.
const drawnOf = (
    record: ShareRecord,
    widget: Widget,
    { info, values }: { info: CardInfo | undefined; values: CardValues },
    target: SlotTarget | null,
): EmbedCard | null => {
    try {
        return { state: 'drawn', text: cardStatementOf(info), rows: hasRows(values), target };
    } catch (error) {
        console.error('embed_fallback_card_failed', {
            share: record.id,
            card: widget.id,
            error: String(error),
        });

        return null;
    }
};

// The load a read gives when reading the card throws an error other than a
// failed read, logged as `embed_fallback_failed`.
const failedDraw = (record: ShareRecord, widget: Widget, error: unknown): FailedLoad => {
    console.error('embed_fallback_failed', {
        share: record.id,
        card: widget.id,
        error: String(error),
    });

    return { state: 'unavailable', code: 'draw_failed' };
};

// The cards `record`'s embed draws (`embedCardsOf`), each slotted one read
// through the loader's cache (`cachedCardValues`): on the frame its record
// pins for a snapshot, under `live` for a live share. A stored card gives
// its payload's facts.
// A late read runs on under `waitUntil` to fill the cache, and `lateLoad`
// logs what it gives.
const embedCards = async (
    deps: EmbedFallbackDeps,
    record: ShareRecord,
    deadlineMs: number,
): Promise<EmbedCard[]> => {
    // Every card stays held, and the cards the embed draws are read below.
    const view = await readRecordView(deps, record, { read: false });
    const shown = embedCardsOf(view).map((widget) => ({
        widget,
        target: isLiveDataCard(widget) ? targetOf(record, view.slots, widget) : null,
    }));
    const reads = shown.flatMap(({ widget, target }) => (target ? [{ widget, target }] : []));
    const logged = ({ widget }: (typeof reads)[number], load: ValuesLoad) => {
        if (load.state === 'unavailable' || load.state === 'refused') {
            console.warn('embed_fallback_card_unavailable', {
                share: record.id,
                card: widget.id,
                code: load.code,
                status: load.status,
            });
        }
    };
    const loads = await loadCards<(typeof reads)[number], ValuesLoad>(
        reads,
        async ({ widget, target }, signal) => {
            try {
                return await cachedCardValues(
                    { ...deps.shares, signal },
                    record.id,
                    target,
                    widget,
                );
            } catch (error) {
                if (isReadFailure(error)) {
                    throw error;
                }

                return failedDraw(record, widget, error);
            }
        },
        {
            deadlineMs,
            fillMs: Math.max(deadlineMs, FILL_DEADLINE_MS),
            waitUntil: deps.waitUntil,
            lateLoad: logged,
        },
    );
    const byId = new Map(reads.map(({ widget }, index) => [widget.id, loads[index]]));

    return shown.map(({ widget, target }): EmbedCard => {
        if (!isLiveDataCard(widget)) {
            return SETTLED;
        }

        if (!target) {
            return (
                (widget.kind !== 'text' &&
                    widget.data &&
                    drawnOf(record, widget, { info: widget.info, values: widget.data }, null)) ||
                SETTLED
            );
        }

        const load = byId.get(widget.id);

        if (!load || (load.state === 'unavailable' && load.code === 'page_deadline')) {
            // A late read: `lateLoad` logs what it gives.
            return { state: 'unavailable', target };
        }

        logged({ widget, target }, load);

        switch (load.state) {
            case 'valued':
                return drawnOf(record, widget, load, target) ?? SETTLED;
            case 'absent':
                return SETTLED;
            case 'refused':
                return { state: 'unavailable', target, refused: true };
            case 'unavailable':
                return { state: 'unavailable', target };
        }
    });
};

// The sources a card credits for a source line, with DFO's calculation for
// a card DFO computed that credits none.
const creditsOf = ({ sources, computed }: CardStatement) =>
    sources.length
        ? sources.map(({ name, licence }) => ({ name, license: licenceOf(licence) }))
        : computed
          ? [{ name: 'DFO calculation' }]
          : [];

const isText = (line: string | null): line is string => !!line;

// The CSV link of a card share's card: the slot's file, pinned to the card
// and frame a snapshot's record names, and none for a stored card or a card
// that draws no rows.
const csvLinksOf = (record: ShareRecord, card: EmbedCard): EmbedFallback['links'] => {
    if (card.state === 'settled' || !card.target) {
        return [];
    }

    // A refused read answers the same for the file, so its link would fail.
    if (card.state === 'unavailable' && card.refused) {
        return [];
    }

    if (card.state === 'drawn' && !card.rows) {
        return [];
    }

    const { slot, card: ref, frame } = card.target;
    const href = frame
        ? shareCsvHref(record.id, slot, { card: ref, frame })
        : `${sharePath(record.id)}/data.csv?${new URLSearchParams({ slot: String(slot) })}`;

    return [{ label: 'CSV', href }];
};

/** The fallback of `record`, from the cards its embed draws, `cards`. */
export const embedFallbackFor = (
    record: ShareRecord,
    cards: readonly EmbedCard[],
): EmbedFallback => {
    const complete = cards.every(({ state }) => state !== 'unavailable');
    const snapshot = record.mode === 'snapshot';
    const page = {
        label: snapshot ? 'Data and sources' : 'Latest data',
        href: sharePath(record.id),
    };

    if (record.kind !== 'card') {
        const line = complete
            ? sourceLineOf(
                  cards.flatMap((card) => (card.state === 'drawn' ? creditsOf(card.text) : [])),
              )
            : null;

        return { lines: line ? [line] : [], links: [page], complete };
    }

    const [card] = cards;

    if (!card || card.state === 'settled') {
        return { lines: [], links: [], complete };
    }

    const lines =
        card.state === 'drawn'
            ? [snapshot ? card.text.lead : null, sourceLineOf(creditsOf(card.text))].filter(isText)
            : [];

    return { lines, links: [page, ...csvLinksOf(record, card)], complete };
};

const noSuchShare = (): Response => missingProblem('There is no such share.');

/**
 * The route's answer for share `id`: `{ lines, links, complete }`, or 404
 * for an id dfo-apis holds no share under and for a search share, which has
 * no embed. A failed read of the share answers dfo-apis' problem. The card
 * reads share `deadlineMs`.
 */
export const embedFallbackResponse = async (
    deps: EmbedFallbackDeps,
    id: string,
    { deadlineMs = FALLBACK_DEADLINE_MS }: { deadlineMs?: number } = {},
): Promise<Response> => {
    let record: ShareRecord | null;

    try {
        record = SHARE_ID.test(id) ? await readShare(deps.shares, id) : null;
    } catch (error) {
        if (error instanceof SharesError) {
            return sharesReadFailure(error);
        }

        throw error;
    }

    if (!record || record.kind === 'search') {
        return noSuchShare();
    }

    const cards = await embedCards(deps, record, deadlineMs);

    return Response.json(embedFallbackFor(record, cards), {
        headers: { 'Cache-Control': 'no-store' },
    });
};
