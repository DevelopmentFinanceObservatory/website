/**
 * The values each data card of a share draws, for the data section of its
 * page (`/s/<id>`) and the page's CSV route (`/s/<id>/data.csv`). The
 * section is server HTML, so a reader without JavaScript, or a program that
 * fetches the page, reads each card's values, which the Studio canvas draws
 * only in the browser for a live share (src/lib/studio/liveCards.ts
 * withholds the numbers the stored copy showed at mint).
 *
 * The section shows each slot's cached read (src/lib/library/chartData.ts,
 * keyed by share id), and its CSV link names the frame that read was drawn
 * on, so the table and the file hold the same values. A cached read lives
 * five minutes, so for a live share the section can be one refresh behind
 * the canvas the browser fills. The cards come from the read of the share
 * the page itself made (`getShare`), so a share taken down answers 404
 * before any cached row is read. Making a share starts the reads
 * (`warmShareChartData`), so the first visit finds them cached.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { readShare, type ShareRecord, type SharesBackend } from '../chat/apisShares.ts';
import type { FrameRef } from '../chat/widgets.ts';
import {
    type ChartTable,
    chartTableOf,
    PAGE_DEADLINE_MS,
    type ReadTiming,
    shareCardsOf,
    shareSlotCharts,
    sourceLineOf,
    withRowBudget,
} from '../library/chartData.ts';
import { requestHost } from '../apiKeys/sameOrigin.ts';
import { requestInvalidProblem } from '../proxy/problem.ts';
import { type Licence, licenceOf } from '../structuredData.ts';
import {
    SHARE_PAGE_DEADLINE_MS,
    slotDataResponse,
    slotOfQuery,
    type SlotDeps,
} from './slotCards.ts';

const EVENTS = {
    unavailable: 'share_chart_data_unavailable',
    unframed: 'share_slot_unframed',
};

// How long a share's creation lets its section's reads run, after its
// response, to fill the cache.
const WARM_DEADLINE_MS = 10_000;

/** One data card of a share's page, as its data section shows it. */
export type ShareChartData = ChartTable & {
    id: string;
    // The card's title, or "Card <n>" for a card with none.
    title: string;
    // What the table's values measure, else the title.
    caption: string;
    lead: string | null;
    // The card's sources, each with its licence where one is stated.
    sources: { name: string; license?: Licence }[];
    sourceLine: string | null;
    // The card's slot CSV, pinned to the frame the table is drawn on.
    csvHref: string;
};

/** The address of share `shareId`'s page. */
export const sharePath = (shareId: string): string => `/s/${encodeURIComponent(shareId)}`;

/** The CSV route's address for slot `slot` of share `shareId`, pinned to
 *  `frame`. */
export const shareCsvHref = (shareId: string, slot: number, frame: FrameRef): string =>
    `${sharePath(shareId)}/data.csv?${new URLSearchParams({
        slot: String(slot),
        spec_id: frame.spec_id,
        content_version: frame.content_version,
    })}`;

/**
 * The table, lead and source line of each data card `share`'s page shows,
 * on the frame of its slot's cached read, in page order, each table cut to
 * the rows `withRowBudget` keeps. The page waits `deadlineMs` for the reads:
 * by default the Library's `PAGE_DEADLINE_MS` for a live share, and
 * `SHARE_PAGE_DEADLINE_MS` for a snapshot, whose page waits that long for
 * its own cards anyway. A card whose read fails or is late is left out and
 * logged as `share_chart_data_unavailable`; a card that draws no rows (a
 * key number) is left out without a log. The section is extra to the
 * page, so any other error is logged as `share_chart_data_failed` and gives
 * no cards.
 */
export const shareChartData = async (
    backend: SharesBackend,
    share: ShareRecord,
    {
        deadlineMs = share.mode === 'snapshot' ? SHARE_PAGE_DEADLINE_MS : PAGE_DEADLINE_MS,
        waitUntil,
    }: ReadTiming = {},
): Promise<ShareChartData[]> => {
    try {
        const read = await shareSlotCharts(
            backend,
            share.id,
            Promise.resolve(shareCardsOf(share)),
            { deadlineMs, waitUntil, events: EVENTS },
        );

        return withRowBudget(
            (read?.charts ?? []).flatMap((chart) => {
                const table = chartTableOf(chart);

                if (!table) {
                    return [];
                }

                const title = chart.title.trim() || `Card ${chart.position}`;
                const sources = chart.sources.map(({ name, licence }) => ({
                    name,
                    license: licenceOf(licence),
                }));

                return [
                    {
                        ...table,
                        id: chart.id,
                        title,
                        caption: chart.measure?.trim() || title,
                        lead: chart.lead,
                        sources,
                        sourceLine: sourceLineOf(sources, { computed: chart.computed }),
                        csvHref: shareCsvHref(share.id, chart.slot, chart.frame),
                    },
                ];
            }),
        );
    } catch (error) {
        console.error('share_chart_data_failed', { share: share.id, error: String(error) });

        return [];
    }
};

/**
 * Read share `shareId`'s cards' slots into the cache its page's data section
 * reads, for a share just made. Run after the response; it never throws, and
 * a failure is logged as `share_chart_data_warm_failed`.
 */
export const warmShareChartData = async (
    backend: SharesBackend,
    shareId: string,
): Promise<void> => {
    try {
        const share = await readShare(backend, shareId);

        if (share) {
            await shareChartData(backend, share, { deadlineMs: WARM_DEADLINE_MS });
        }
    } catch (error) {
        console.error('share_chart_data_warm_failed', { share: shareId, error: String(error) });
    }
};

/** The origin `request` was sent to, behind Cloudflare and Cloud Run as
 *  well: the host `requestHost` names, under the first `X-Forwarded-Proto`
 *  entry, else the request URL's own. */
const citeOrigin = (request: Request): string => {
    const url = new URL(request.url);
    const host = requestHost(request.headers) ?? url.host;
    const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim();

    return `${protocol ? `${protocol}:` : url.protocol}//${host}`;
};

/**
 * `GET /s/<id>/data.csv?slot=<n>[&spec_id=&content_version=]`: the data
 * file of slot `n` of share `id`, dfo-apis' unbundled CSV export, through
 * `slotDataResponse`. With `spec_id` and `content_version`, as the page's
 * link names them, the file is on that frame, so it holds the table's
 * values; dfo-apis' 404 `frame_not_served` and 410 `frame_expired` pass
 * through. Without them it is on the frame the slot serves (the newest for
 * a live share, the pinned one for a snapshot). Each request reads dfo-apis,
 * which answers 404 for a share taken down. A missing or malformed `slot`,
 * or one frame parameter without the other, is 400 `request_invalid`. The
 * file's `Link` header names the share's page as the address to cite, on
 * the origin `request` was sent to (`citeOrigin`).
 */
export const shareCsvResponse = async (
    deps: SlotDeps,
    shareId: string,
    request: Request,
): Promise<Response> => {
    const query = new URL(request.url).searchParams;
    const slot = slotOfQuery(query.get('slot'));
    const specId = query.get('spec_id');
    const contentVersion = query.get('content_version');

    if (slot === null) {
        return requestInvalidProblem('Name the card with slot, a whole number from 1.');
    }

    if ((specId === null) !== (contentVersion === null)) {
        return requestInvalidProblem(
            'Name a frame with both spec_id and content_version, or with neither.',
        );
    }

    const response = await slotDataResponse(
        deps,
        shareId,
        new URLSearchParams({ slot: String(slot), format: 'csv', bundle: 'false' }),
        {
            frame:
                specId === null || contentVersion === null
                    ? null
                    : { spec_id: specId, content_version: contentVersion },
        },
    );

    if (response.ok) {
        response.headers.set(
            'Link',
            `<${new URL(sharePath(shareId), citeOrigin(request)).href}>; rel="cite-as"`,
        );
    }

    return response;
};
