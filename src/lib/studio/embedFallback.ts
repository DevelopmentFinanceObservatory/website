/**
 * `GET /api/share/<id>/embed-fallback`: the text after a share's embed frame, from the cards
 * `/embed/<id>` draws and the address the share is cited by.
 *
 * The card reads share one deadline, longer than a page's, since the dialog shows the bare frame
 * meanwhile. A source line names every publisher or none, so while a card is unavailable the answer
 * is the page link alone, with a card share's CSV link, and `complete` is false, and the dialog
 * asks again. A card whose read is refused for good has unknown facts, and counts as read only when
 * the citation a published artifact stored for it credits a source.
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
    planEnded,
} from '../share/embedPlan.ts';
import { type EmbedTextCard, embedTextOf } from '../share/embedText.ts';
import { CARD_READ_DEADLINE_MS } from '../share/readBudgets.ts';
import { storedCreditsOf } from '../share/storedCredits.ts';
import type { CitedShare } from '../library/citableAddress.ts';
import { licenceOf } from '../structuredData.ts';
import type { EmbedFallback } from './embedSnippet.ts';
import { sharePath } from './shareData.ts';
import { readRecordView, type SlotDeps } from './slotCards.ts';

// How long the route waits for the cards' reads, and how long after the batch starts a live share's
// late read may run on to fill the cache.
const FALLBACK_DEADLINE_MS = 8_000;
const FILL_DEADLINE_MS = CARD_READ_DEADLINE_MS;

export type EmbedFallbackDeps = SlotDeps & {
    component: (id: string) => Promise<Component | null>;
    cited: (shareId: string, address?: string) => Promise<CitedShare>;
    waitUntil?: (pending: Promise<unknown>) => void;
};

const failedDraw = (shareId: string, cardId: string, error: unknown): FailedLoad => {
    console.error('embed_fallback_failed', {
        share: shareId,
        card: cardId,
        error: String(error),
    });

    return { state: 'unavailable', code: 'draw_failed' };
};

const isLate = (load: CardLoad | ValuesLoad): boolean =>
    load.state === 'unavailable' && load.code === 'page_deadline';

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

// A late read runs on under `waitUntil` to fill the cache.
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

            if (!isLate(load)) {
                logged(read, load);
            }

            return [read.id, load];
        }),
    );
};

// A card DFO computed that credits no source is credited to DFO's calculation.
const creditsOf = ({ sources, computed }: CardStatement): CardCredit[] =>
    sources.length
        ? sources.map(({ key, name, licence }) => {
              const license = licenceOf(licence);

              return key ? { name, key, license } : { name, license };
          })
        : computed
          ? [{ name: 'DFO calculation' }]
          : [];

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

// A card share's card whose read failed or ran late keeps its CSV link. A card refused for good,
// and on a canvas or conversation a card that credits nothing, is credited by the citation a
// published artifact stored for it (`storedCreditsOf`), found by its id or by its place in
// `share.dataIds`.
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

/** A card the plan reads and `loads` lacks is unavailable. */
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
        planEnded(plan, loads),
    );

const readFailure = (error: unknown): SharesError | null =>
    error instanceof SharesError
        ? error
        : error instanceof ComponentError
          ? new SharesError(error.code, { status: error.status, retryable: error.retryable })
          : null;

// A host page's copy is what search engines read, so they leave this answer unindexed.
const answer = (text: EmbedFallback): Response =>
    Response.json(text, {
        headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' },
    });

const noSuchShare = (): Response => missingProblem('There is no such share.');

/**
 * 404 for an id dfo-apis has no share under and for a search share, which has no embed. The answer
 * is not stored, so an incomplete one is read afresh when asked again.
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
