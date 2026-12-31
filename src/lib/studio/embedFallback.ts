/**
 * `GET /api/share/<id>/embed-fallback`: the text after a share's embed frame
 * (`embedTextFor`, over `embedTextOf` in src/lib/share/embedText.ts), from
 * the cards `/embed/<id>` draws (`embedPlanOf` in src/lib/share/embedPlan.ts)
 * and the address the share is cited by (`citeAs`).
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
 * A v2 component's text comes from the component its page shows
 * (`componentEmbedText` in src/lib/components/embedText.ts).
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { readShare, SHARE_ID, SharesError, type ShareRecord } from '../chat/apisShares.ts';
import { sharesReadFailure } from '../chat/shareRefusal.ts';
import { type Component, ComponentError } from '../components/client.ts';
import { componentEmbedText } from '../components/embedText.ts';
import { COMPONENT_ID } from '../components/paths.ts';
import { missingProblem } from '../proxy/problem.ts';
import { type CardStatement, sourceLineOf } from '../share/cardFacts.ts';
import { type CardCredit, pinnedCsvHref } from '../share/cardDisclosure.ts';
import {
    cachedCardValues,
    type CardLoad,
    type FailedLoad,
    isReadFailure,
    loadCards,
    type SlotTarget,
    type ValuesLoad,
} from '../share/cardLoad.ts';
import {
    drawnOf,
    type EmbedCard,
    type EmbedPlan,
    embedPlanOf,
    heldValuesOf,
} from '../share/embedPlan.ts';
import { type EmbedTextCard, embedTextOf } from '../share/embedText.ts';
import { allEnded } from '../share/servedCard.ts';
import { CARD_READ_DEADLINE_MS } from '../share/readBudgets.ts';
import { storedCreditsOf } from '../share/storedCredits.ts';
import type { CitedShare } from '../library/citableAddress.ts';
import { licenceOf } from '../structuredData.ts';
import type { EmbedFallback } from './embedSnippet.ts';
import { sharePath } from './shareData.ts';
import { readRecordView, type SlotDeps } from './slotCards.ts';

// How long the route waits for the cards' reads, and how long after the
// batch starts a live share's late read may run on to fill the cache, the
// longest a shared card read runs.
const FALLBACK_DEADLINE_MS = 8_000;
const FILL_DEADLINE_MS = CARD_READ_DEADLINE_MS;

/** The route's reads: the share's, its slots', a component as its page shows
 *  it (`component`, `getComponentShare`), and how the share is cited
 *  (`cited`, `citedShareOf` in src/lib/library/citableAddress.ts). */
export type EmbedFallbackDeps = SlotDeps & {
    component: (id: string) => Promise<Component | null>;
    cited: (shareId: string, address?: string) => Promise<CitedShare>;
    waitUntil?: (pending: Promise<unknown>) => void;
};

// The load a read gives when reading the card throws an error other than a
// failed read, logged as `embed_fallback_failed`.
const failedDraw = (shareId: string, cardId: string, error: unknown): FailedLoad => {
    console.error('embed_fallback_failed', {
        share: shareId,
        card: cardId,
        error: String(error),
    });

    return { state: 'unavailable', code: 'draw_failed' };
};

// Whether `load` is a read that missed its batch's deadline.
const isLate = (load: CardLoad | ValuesLoad): boolean =>
    load.state === 'unavailable' && load.code === 'page_deadline';

// What the text knows of data card `id` of share `shareId`, which reads
// `target`, from its load: the Library page's drawn card (`cachedCardLoad`)
// or the route's info and values (`cachedCardValues`). It gives what the
// card states (`drawnOf`), nothing to state, a refusal for good, or nothing
// yet, for a read that failed, ran late or was never made (`load`
// undefined).
const embedCardOf = (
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

// The loads of the cards `plan` reads, by card id, each slotted one read
// through the loader's cache (`cachedCardValues`): on the frame its record
// pins for a snapshot, under `live` for a live share. A late read runs on
// under `waitUntil` to fill the cache, and `lateLoad` logs what it gives.
const embedLoads = async (
    deps: EmbedFallbackDeps,
    plan: EmbedPlan,
    deadlineMs: number,
): Promise<Map<string, ValuesLoad>> => {
    const shareId = plan.share.id;
    const reads = plan.cards.flatMap((card) => ('target' in card ? [card] : []));
    const logged = ({ id }: (typeof reads)[number], load: ValuesLoad) => {
        if (load.state === 'unavailable' || load.state === 'refused') {
            console.warn('embed_fallback_card_unavailable', {
                share: shareId,
                card: id,
                code: load.code,
                status: load.status,
            });
        }
    };
    const loads = await loadCards<(typeof reads)[number], ValuesLoad>(
        reads,
        async ({ id, target, held }, signal, confirm) => {
            try {
                return await cachedCardValues({ ...deps.shares, signal }, shareId, target, held, {
                    confirm,
                });
            } catch (error) {
                if (isReadFailure(error)) {
                    throw error;
                }

                return failedDraw(shareId, id, error);
            }
        },
        {
            deadlineMs,
            fillMs: Math.max(deadlineMs, FILL_DEADLINE_MS),
            waitUntil: deps.waitUntil,
            lateLoad: logged,
        },
    );

    return new Map(
        reads.map((read, index) => {
            const load = loads[index] as ValuesLoad;

            // A late read is logged by `lateLoad` when it ends.
            if (!isLate(load)) {
                logged(read, load);
            }

            return [read.id, load];
        }),
    );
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

// The text after the embed frame of share `share`, cited as `cited` says
// (`embedTextOf`), from the cards its embed draws, `cards`, and whether
// nothing updates them any more (`ended`). A card with no
// slot or no rows has no CSV link, and a card share's card whose read failed
// or ran late keeps its slot's CSV link. A card refused for good is credited
// by the citation a published artifact stored for it (`storedCreditsOf`),
// found by its id or by its place among `share.dataIds`, the data cards the
// share's page shows (`shownDataCardIds`), and counts as read only when that
// citation credits a source. On a canvas or conversation, a card that draws
// nothing or draws no credits is credited by its stored citation too.
const embedFallbackFor = (
    share: EmbedPlan['share'],
    cards: readonly EmbedCard[],
    { citeAs, cardCites }: CitedShare,
    ended: boolean,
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
        ended,
    });
};

/**
 * The text after the embed frame of the share `plan` names, cited as `cited`
 * says, from `loads`, the loads of the cards it reads by card id (the
 * route's info and values, or the Library page's drawn cards): each card
 * the plan reads drawn from its load (`embedCardOf`), unavailable when
 * `loads` holds none, and each card the plan knows as it knows it. The
 * share's embed text route and the Library page (`libraryPageData`) both
 * build the text here.
 */
export const embedTextFor = (
    plan: EmbedPlan,
    loads: ReadonlyMap<string, CardLoad | ValuesLoad>,
    cited: CitedShare,
): EmbedFallback =>
    embedFallbackFor(
        plan.share,
        plan.cards.map((card) =>
            'known' in card
                ? card.known
                : embedCardOf(plan.share.id, card.id, card.target, loads.get(card.id)),
        ),
        cited,
        allEnded([...loads.values()]),
    );

// A read `sharesReadFailure` words, or null for any other error.
const readFailure = (error: unknown): SharesError | null =>
    error instanceof SharesError
        ? error
        : error instanceof ComponentError
          ? new SharesError(error.code, { status: error.status, retryable: error.retryable })
          : null;

// A host page's copy is what search engines read, so they leave this answer
// unindexed.
const answer = (text: EmbedFallback): Response =>
    Response.json(text, {
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });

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
        if (COMPONENT_ID.test(id)) {
            const component = await deps.component(id);

            if (!component) return noSuchShare();

            const { citeAs } = await deps.cited(id, component.shareCode ?? id);

            return answer(componentEmbedText(component, citeAs));
        }

        record = SHARE_ID.test(id) ? await readShare(deps.shares, id) : null;
    } catch (error) {
        const failure = readFailure(error);

        if (failure) {
            return sharesReadFailure(failure);
        }

        throw error;
    }

    if (!record || record.kind === 'search') {
        return noSuchShare();
    }

    // Every card stays held, and the cards the embed draws are read below.
    const view = await readRecordView(deps, record, { read: false });
    const plan = embedPlanOf({ ...record, kind: record.kind }, view);
    const [loads, cited] = await Promise.all([
        embedLoads(deps, plan, deadlineMs),
        deps.cited(record.id),
    ]);

    return answer(embedTextFor(plan, loads, cited));
};
