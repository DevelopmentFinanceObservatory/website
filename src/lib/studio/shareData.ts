/**
 * The values each data card of a share draws, for the data section of its
 * page (`/s/<id>`) and the page's CSV route (`/s/<id>/data.csv`). The
 * section is server HTML, so a reader without JavaScript, or a program that
 * fetches the page, reads the card's current numbers, which the Studio
 * canvas draws only in the browser for a live share (src/lib/studio/liveCards.ts
 * withholds the numbers the stored copy showed at mint).
 *
 * The section reads the slots through the Library's cache
 * (src/lib/library/chartData.ts), keyed by share id, and takes the share's
 * cards from the read the page itself made (`getShare`), so a share taken
 * down answers 404 before any cached row is read.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import type { ShareRecord, SharesBackend } from '../chat/apisShares.ts';
import {
    type ChartTable,
    chartTableOf,
    type ReadTiming,
    shareCardsOf,
    shareSlotCharts,
    sourceLineOf,
    withRowBudget,
} from '../library/chartData.ts';
import { requestInvalidProblem } from '../proxy/problem.ts';
import { SITE_ORIGIN } from '../site.ts';
import { licenceOf } from '../structuredData.ts';
import {
    SHARE_PAGE_DEADLINE_MS,
    slotDataResponse,
    slotOfQuery,
    type SlotDeps,
} from './slotCards.ts';

/** One data card of a share's page, as its data section shows it. */
export type ShareChartData = ChartTable & {
    id: string;
    // The card's title, or "Card <n>" for a card with none.
    title: string;
    // What the table's values measure, else the title.
    caption: string;
    lead: string | null;
    sourceLine: string | null;
    // The card's slot CSV, on the frame the slot serves.
    csvHref: string;
};

/** The address of share `shareId`'s page. */
export const sharePath = (shareId: string): string => `/s/${encodeURIComponent(shareId)}`;

/** The CSV route's address for slot `slot` of share `shareId`. */
export const shareCsvHref = (shareId: string, slot: number): string =>
    `${sharePath(shareId)}/data.csv?slot=${slot}`;

/**
 * The table, lead and source line of each data card `share`'s page shows,
 * on the frame its slot serves, live and snapshot shares alike, in page
 * order. Each table is cut to the rows `withRowBudget` keeps. A card whose
 * read fails, is not done in `deadlineMs` (by default the snapshot cards'
 * `SHARE_PAGE_DEADLINE_MS`, as the page waits for those anyway), or draws no
 * rows (a key number,
 * a note) is left out and logged as `share_chart_data_unavailable`.
 */
export const shareChartData = async (
    backend: SharesBackend,
    share: ShareRecord,
    { deadlineMs = SHARE_PAGE_DEADLINE_MS, waitUntil }: ReadTiming = {},
): Promise<ShareChartData[]> => {
    const read = await shareSlotCharts(backend, share.id, Promise.resolve(shareCardsOf(share)), {
        deadlineMs,
        waitUntil,
        event: 'share_chart_data_unavailable',
    });

    return withRowBudget(
        (read?.charts ?? []).flatMap((chart) => {
            const table = chartTableOf(chart);

            if (!table) {
                return [];
            }

            const title = chart.title.trim() || `Card ${chart.position}`;

            return [
                {
                    ...table,
                    id: chart.id,
                    title,
                    caption: chart.measure?.trim() || title,
                    lead: chart.lead,
                    sourceLine: sourceLineOf(
                        chart.sources.map(({ name, licence }) => ({
                            name,
                            license: licenceOf(licence),
                        })),
                        { computed: chart.computed },
                    ),
                    csvHref: shareCsvHref(share.id, chart.slot),
                },
            ];
        }),
    );
};

/**
 * `GET /s/<id>/data.csv?slot=<n>`: the data file of slot `n` of share `id`,
 * dfo-apis' unbundled CSV export on the frame the slot serves (the newest
 * for a live share, the pinned one for a snapshot), as the share's own data
 * route serves it (`slotDataResponse`). Each request reads dfo-apis, which
 * answers 404 for a share taken down. A missing or malformed `slot` is 400
 * `request_invalid`. The file's `Link` header names the share's page as the
 * address to cite.
 */
export const shareCsvResponse = async (
    deps: SlotDeps,
    shareId: string,
    query: URLSearchParams,
): Promise<Response> => {
    const slot = slotOfQuery(query.get('slot'));

    if (slot === null) {
        return requestInvalidProblem('Name the card with slot, a whole number from 1.');
    }

    const response = await slotDataResponse(
        deps,
        shareId,
        new URLSearchParams({ slot: String(slot), format: 'csv', bundle: 'false' }),
    );

    if (response.ok) {
        response.headers.set(
            'Link',
            `<${new URL(sharePath(shareId), SITE_ORIGIN).href}>; rel="cite-as"`,
        );
    }

    return response;
};
