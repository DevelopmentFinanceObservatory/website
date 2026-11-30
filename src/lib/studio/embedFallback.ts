/**
 * `GET /api/share/<id>/embed-fallback`: the text after a share's embed frame
 * (`embedTextOf` in src/lib/share/embedText.ts), from the cards `/embed/<id>`
 * draws (`embedCardsOf`) and the address the share is cited by (`citeAs`).
 * The Studio Share dialog and a Library artifact's Embed both ask it.
 *
 * Only the cards the embed draws are read, each through the loader's cache
 * (`cachedCardValues`), with no drawing or values table made: a snapshot's
 * on the frame its record pins, so a read of another frame states nothing,
 * and a live share's under `live`. The reads share one deadline, longer
 * than a page's, since the dialog shows the bare frame meanwhile. A card
 * whose read throws a fault of its own is logged as
 * `embed_fallback_failed` and counts as unavailable. A card whose read is
 * refused for good (`refused`, such as dfo-apis' 410 for a frame it does
 * not hold) has unknown facts, and counts as read only when the citation a
 * published artifact stored for it credits a source. A note or a card with
 * no rows has nothing to state and counts as settled. A source line names
 * every publisher or none: while a card the embed draws is unavailable, the
 * answer is the page link alone, with a card share's CSV link, and
 * `complete` is false, and the dialog asks again.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { readShare, SHARE_ID, SharesError, type ShareRecord } from '../chat/apisShares.ts';
import { sharesReadFailure } from '../chat/shareRefusal.ts';
import { missingProblem } from '../proxy/problem.ts';
import type { ShareKind } from '../chat/sharePrune.ts';
import type { CardInfo, CardValues, Widget } from '../chat/widgets.ts';
import { type CardStatement, cardStatementOf, hasRows, sourceLineOf } from '../share/cardFacts.ts';
import { type CardCredit, pinnedCsvHref } from '../share/cardDisclosure.ts';
import {
    cachedCardValues,
    type CardLoad,
    type FailedLoad,
    isReadFailure,
    loadCards,
    type SlotTarget,
    slotTargetOf,
    type ValuesLoad,
} from '../share/cardLoad.ts';
import { type EmbedTextCard, embedTextOf } from '../share/embedText.ts';
import { CARD_READ_DEADLINE_MS } from '../share/readBudgets.ts';
import { storedCreditsOf } from '../share/storedCredits.ts';
import type { CitedShare } from '../library/citableAddress.ts';
import { licenceOf } from '../structuredData.ts';
import type { EmbedFallback } from './embedSnippet.ts';
import { embedCardsOf, isLiveDataCard } from './liveCards.ts';
import { sharePath } from './shareData.ts';
import { readRecordView, shownDataCardIds, type SlotDeps } from './slotCards.ts';

// How long the route waits for the cards' reads, and how long after the
// batch starts a live share's late read may run on to fill the cache, the
// longest a shared card read runs.
const FALLBACK_DEADLINE_MS = 8_000;
const FILL_DEADLINE_MS = CARD_READ_DEADLINE_MS;

/** What the fallback knows of one card the embed draws, by its payload id:
 *  what its info states (`CardStatement`) and whether its values make a
 *  row, with the slot it reads (null for a stored card); nothing to state,
 *  as for a note or a card with no data; what dfo-apis refused for good; or
 *  what it does not have, from a read that failed or ran late, with the slot
 *  it reads. A slot card's drawing and values table are never made here
 *  (`cachedCardValues`). */
export type EmbedCard = { id: string } & (
    | { state: 'drawn'; text: CardStatement; rows: boolean; target: SlotTarget | null }
    | { state: 'settled' }
    | { state: 'refused' }
    | { state: 'unavailable'; target: SlotTarget | null }
);

/** The route's reads: the share's, its slots', and how the share is cited
 *  (`cited`, `citedShareOf` in src/lib/library/citableAddress.ts). */
export type EmbedFallbackDeps = SlotDeps & {
    cited: (shareId: string) => Promise<CitedShare>;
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

// What card `id` of share `shareId` states from its `info` and `values`,
// or null. A card whose info or values cannot be read is logged and states
// nothing.
const drawnOf = (
    shareId: string,
    id: string,
    { info, values }: { info: CardInfo | undefined; values: CardValues },
    target: SlotTarget | null,
): EmbedCard | null => {
    try {
        return {
            id,
            state: 'drawn',
            text: cardStatementOf(info),
            rows: hasRows(values),
            target,
        };
    } catch (error) {
        console.error('embed_fallback_card_failed', {
            share: shareId,
            card: id,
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

// The info and values a drawn or stored card holds, or null for a note or a
// card with no data (`holdsData`).
const heldValuesOf = (widget: Widget): { info: CardInfo | undefined; values: CardValues } | null =>
    widget.kind !== 'text' && widget.data ? { info: widget.info, values: widget.data } : null;

// Whether `load` is a read that missed its batch's deadline.
const isLate = (load: CardLoad | ValuesLoad): boolean =>
    load.state === 'unavailable' && load.code === 'page_deadline';

/** What the text knows of data card `id` of share `shareId`, which reads
 *  `target`, from its load: the Library page's drawn card (`cachedCardLoad`)
 *  or the route's info and values (`cachedCardValues`). It gives what the
 *  card states (`drawnOf`), nothing to state, a refusal for good, or nothing
 *  yet, for a read that failed, ran late or was never made (`load`
 *  undefined). The route and the Library page both read a card's load
 *  through it. */
export const embedCardOf = (
    shareId: string,
    id: string,
    target: SlotTarget,
    load: CardLoad | ValuesLoad | undefined,
): EmbedCard => {
    if (!load || isLate(load)) {
        return { id, state: 'unavailable', target };
    }

    switch (load.state) {
        case 'drawn': {
            const held = heldValuesOf(load.widget);

            return (held && drawnOf(shareId, id, held, target)) ?? { id, state: 'settled' };
        }
        case 'valued':
            return drawnOf(shareId, id, load, target) ?? { id, state: 'settled' };
        case 'absent':
            return { id, state: 'settled' };
        case 'refused':
            return { id, state: 'refused' };
        case 'unavailable':
            return { id, state: 'unavailable', target };
    }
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
        const { id } = widget;
        const settled = { id, state: 'settled' } as const;

        if (!isLiveDataCard(widget)) {
            return settled;
        }

        if (!target) {
            const held = heldValuesOf(widget);

            return (held && drawnOf(record.id, id, held, null)) ?? settled;
        }

        const load = byId.get(widget.id);

        // A late read is logged by `lateLoad` when it ends.
        if (load && !isLate(load)) {
            logged({ widget, target }, load);
        }

        return embedCardOf(record.id, id, target, load);
    });
};

// The sources a card credits, each with the key a Library artifact's stored
// citation knows it by, and DFO's calculation for a card DFO computed that
// credits none, as a page's data disclosure credits them (`cardDisclosureOf`).
const creditsOf = ({ sources, computed }: CardStatement): CardCredit[] =>
    sources.length
        ? sources.map(({ key, name, licence }) => {
              const license = licenceOf(licence);

              return key ? { name, key, license } : { name, license };
          })
        : computed
          ? [{ name: 'DFO calculation' }]
          : [];

// The CSV link of a card read from `target` on the page `pagePath`, beside
// it: pinned to the card and frame a snapshot's record names, and the
// slot's current file for a live share. The share's CSV route names the
// slot; the Library's serves a card share's one card with none named.
const csvHrefOf = (shareId: string, pagePath: string, target: SlotTarget): string => {
    const path = `${pagePath}/data.csv`;
    const query: Record<string, string> =
        pagePath === sharePath(shareId) ? { slot: String(target.slot) } : {};

    if (target.frame) {
        return pinnedCsvHref(path, query, { card: target.card, frame: target.frame });
    }

    const search = new URLSearchParams(query).toString();

    return search ? `${path}?${search}` : path;
};

// What the text reads of drawn card `card`, as a page's data disclosure
// states it beside its table (`cardDisclosureOf`): its lead, source line and
// credits, with `csvHref` when it has rows; null when it states none of
// them.
const textCardOf = (
    { text, rows }: Extract<EmbedCard, { state: 'drawn' }>,
    csvHref: string | null,
): EmbedTextCard | null => {
    const credits = creditsOf(text);
    const sourceLine = sourceLineOf(credits);

    return rows || text.lead || sourceLine
        ? { lead: text.lead, sourceLine, credits, csvHref: rows ? csvHref : null }
        : null;
};

/**
 * The text after the embed frame of share `share`, cited as `cited` says
 * (`embedTextOf`), from the cards its embed draws, `cards`. A card with no
 * slot or no rows has no CSV link, and a card share's card whose read failed
 * or ran late keeps its slot's CSV link. A card refused for good is credited
 * by the citation a published artifact stored for it (`storedCreditsOf`),
 * found by its id or by its place among `share.dataIds`, the data cards the
 * share's page shows (`shownDataCardIds`), and counts as read only when that
 * citation credits a source. On a canvas or conversation, a card that draws
 * nothing or draws no credits is credited by its stored citation too.
 */
export const embedFallbackFor = (
    share: Pick<ShareRecord, 'id' | 'mode'> & {
        kind: Exclude<ShareKind, 'search'>;
        dataIds: readonly string[];
    },
    cards: readonly EmbedCard[],
    { citeAs, cardCites }: CitedShare,
): EmbedFallback => {
    const pagePath = new URL(citeAs).pathname;
    const csvOf = (target: SlotTarget | null) =>
        target ? csvHrefOf(share.id, pagePath, target) : null;
    const storedOf = (id: string) =>
        cardCites ? storedCreditsOf(cardCites, id, share.dataIds.indexOf(id)) : [];
    const textCards = cards.flatMap((card): EmbedTextCard[] => {
        const own = card.state === 'drawn' ? textCardOf(card, csvOf(card.target)) : null;

        if (card.state === 'unavailable') {
            return [{ lead: null, sourceLine: null, credits: [], csvHref: csvOf(card.target) }];
        }

        if (card.state === 'refused') {
            const credits = storedOf(card.id);

            return credits.length
                ? [{ lead: null, sourceLine: sourceLineOf(credits), credits, csvHref: null }]
                : [];
        }

        if (share.kind === 'card' || own?.credits.length) {
            return own ? [own] : [];
        }

        const credits = storedOf(card.id);

        if (own) {
            return [{ ...own, credits }];
        }

        return credits.length ? [{ lead: null, sourceLine: null, csvHref: null, credits }] : [];
    });

    return embedTextOf(textCards, {
        kind: share.kind,
        mode: share.mode,
        citeAs,
        complete: cards.every(
            (card) =>
                card.state !== 'unavailable' &&
                (card.state !== 'refused' || storedOf(card.id).length > 0),
        ),
    });
};

const noSuchShare = (): Response => missingProblem('There is no such share.');

/**
 * The route's answer for share `id`: `{ lines, links, complete }`, not
 * stored, so an incomplete answer is read afresh when asked again; or 404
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

    const [cards, cited] = await Promise.all([
        embedCards(deps, record, deadlineMs),
        deps.cited(record.id),
    ]);

    // A host page's copy is what search engines read, so they leave this
    // answer unindexed.
    const share = { ...record, kind: record.kind, dataIds: shownDataCardIds(record) };

    return Response.json(embedFallbackFor(share, cards, cited), {
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });
};
