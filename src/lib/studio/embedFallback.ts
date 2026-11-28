/**
 * `GET /api/share/<id>/embed-fallback`: the text the Share dialog puts after
 * a share's embed frame (src/lib/studio/embedSnippet.ts). A card share gets
 * its card's lead sentence and source line, from the values its page's data
 * section shows (`shareChartData`), then a link to its data and sources and
 * one to its card's CSV. A canvas share gets one source line for all its
 * cards and the data link alone, since one sentence cannot stand for a
 * canvas. The data link goes to the share's page, `/s/<id>`. The CSV link
 * names no frame: a host page keeps the code longer than dfo-apis keeps a
 * frame, so the link reads the slot's current file.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { readShare, SHARE_ID, SharesError, type SharesBackend } from '../chat/apisShares.ts';
import type { ShareRecord } from '../chat/apisShares.ts';
import { sharesReadFailure } from '../chat/shareRefusal.ts';
import { type ReadTiming, shareCardsOf, sourceLineOf } from '../library/chartData.ts';
import { missingProblem } from '../proxy/problem.ts';
import type { EmbedFallback } from './embedSnippet.ts';
import { type ShareChartData, shareChartData, sharePath } from './shareData.ts';

export type EmbedFallbackDeps = {
    backend: SharesBackend;
    waitUntil?: ReadTiming['waitUntil'];
};

/** The fallback of `share`, from its data cards' `cards`. */
export const embedFallbackFor = (
    share: ShareRecord,
    cards: readonly ShareChartData[],
): EmbedFallback => {
    const data = { label: 'Data and sources', href: sharePath(share.id) };

    if (share.kind !== 'card') {
        const sourceLine = sourceLineOf(cards.flatMap(({ sources }) => sources));

        return { lines: sourceLine ? [sourceLine] : [], links: [data] };
    }

    const [card] = cards;
    const [shown] = shareCardsOf(share).cards;
    const lines = [card?.lead, card?.sourceLine].filter((line): line is string => !!line);
    const csv = shown
        ? [
              {
                  label: 'CSV',
                  href: `${sharePath(share.id)}/data.csv?${new URLSearchParams({ slot: String(shown.slot) })}`,
              },
          ]
        : [];

    return { lines, links: [data, ...csv] };
};

const noSuchShare = (): Response => missingProblem('There is no such share.');

/**
 * The route's answer for share `id`: `{ lines, links }`, or 404 for an id
 * dfo-apis holds no share under and for a search share, which has no
 * embed. A failed read of the share answers dfo-apis' problem. A card whose
 * read fails or is late gives no lines. The reads wait as long as the
 * share's page does (`shareChartData`'s default deadlines).
 */
export const embedFallbackResponse = async (
    deps: EmbedFallbackDeps,
    id: string,
): Promise<Response> => {
    let share: ShareRecord | null;

    try {
        share = SHARE_ID.test(id) ? await readShare(deps.backend, id) : null;
    } catch (error) {
        if (error instanceof SharesError) {
            return sharesReadFailure(error);
        }

        throw error;
    }

    if (!share || share.kind === 'search') {
        return noSuchShare();
    }

    const cards = await shareChartData(deps.backend, share, { waitUntil: deps.waitUntil });

    return Response.json(embedFallbackFor(share, cards), {
        headers: { 'Cache-Control': 'no-store' },
    });
};
