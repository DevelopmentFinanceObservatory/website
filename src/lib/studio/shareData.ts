/**
 * The values each data card of a share draws, for the data section of its
 * page (`/s/<id>`) and the page's CSV route (`/s/<id>/data.csv`). The
 * section is server HTML, so a reader without JavaScript, or a program that
 * fetches the page, reads each card's values, which the Studio canvas draws
 * only in the browser for a live share (src/lib/studio/liveCards.ts
 * withholds the numbers the stored copy showed at mint).
 *
 * The section discloses the data cards the page's Studio draws
 * (`dataCardsOf` over the view the page hands it). A snapshot's or a
 * conversation's section is the view itself (`disclosureOfView`): the cards
 * its page drew from their slots on the frames the record pins, and the
 * stored cards its payload keeps, so the section makes no reads of its own
 * and states what the Studio states. A live share's cards leave the server
 * held, so its section reads each slot through the loader's cache
 * (`liveDisclosure`, src/lib/share/cardLoad.ts), keyed by `live`, and can be
 * one refresh behind the canvas the browser fills. Making a live share
 * starts those reads (`warmShareChartData`), so the first visit finds them
 * cached. Each slotted card's CSV link names the card and frame its table
 * was drawn on, so the file holds the table's rows. A key number with a
 * change holds more in its file than in its table, the periods the change
 * compares, and its note beside the link says so (`rowsCoverFile`).
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import { requestHost } from '../apiKeys/sameOrigin.ts';
import {
    bodyBytes,
    readShare,
    readSlotFile,
    type ShareRecord,
    type SharesBackend,
    type SlotPin,
} from '../chat/apisShares.ts';
import type { FrameRef, Widget } from '../chat/widgets.ts';
import {
    type CardFacts,
    cardFactsOf,
    type ChartTable,
    chartTableOf,
    sourceLineOf,
    withRowBudget,
} from '../share/cardFacts.ts';
import { readFailureResponse } from '../library/chartData.ts';
import {
    cachedCardLoad,
    type CardLoad,
    isReadFailure,
    loadCards,
    slotTargetOf,
} from '../share/cardLoad.ts';
import { problem, type ProblemStatus, requestInvalidProblem } from '../proxy/problem.ts';
import { licenceOf } from '../structuredData.ts';
import { dataCardsOf, type SharedView } from './liveCards.ts';
import {
    pageCards,
    readRecordView,
    REQUEST_REFUSALS,
    slotOfQuery,
    slotPinOfQuery,
    type SlotDeps,
} from './slotCards.ts';

// How long a live share's page waits for its section's reads, as a Library
// page does, and how long after the batch starts a late read may run on to
// fill the cache.
const LIVE_DEADLINE_MS = 1_500;
const FILL_DEADLINE_MS = 10_000;

// How long a share's creation lets its section's reads run, after its
// response, to fill the cache.
const WARM_DEADLINE_MS = 10_000;

// One CSV export call: dfo-apis stops a component route at 30 seconds.
const EXPORT_DEADLINE_MS = 35_000;

// The note beside the CSV link of a key number whose file holds the periods
// its change compares beside its table's row (`rowsCoverFile`).
const FILE_NOTE = 'The file also holds the values for the periods the change compares.';

/**
 * One data card of a share's page, as its data section shows it. A card
 * whose values make rows shows their table, cut to `withRowBudget`'s
 * budget; a card with none shows its lead and source line alone, `window`
 * null.
 */
export type ShareChartData = Omit<ChartTable, 'window'> & {
    id: string;
    // The title the share saved for the card, else its own, else "Card <n>".
    title: string;
    // What the table's values measure, else the title.
    caption: string;
    // The periods all rows span; null when the card has none.
    window: ChartTable['window'] | null;
    lead: string | null;
    sourceLine: string | null;
    // The card's slot CSV, pinned to the card and frame the table is drawn
    // on; null for a stored card, which has no slot, and a card with no rows.
    csvHref: string | null;
    // A sentence beside the CSV link when the file holds more than the
    // table, as `FILE_NOTE` says; null otherwise.
    fileNote: string | null;
};

/** The address of share `shareId`'s page. */
export const sharePath = (shareId: string): string => `/s/${encodeURIComponent(shareId)}`;

/** The CSV route's address for slot `slot` of share `shareId`, pinned to
 *  `pin`'s card and frame. */
export const shareCsvHref = (shareId: string, slot: number, { card, frame }: SlotPin): string =>
    `${sharePath(shareId)}/data.csv?${new URLSearchParams({
        slot: String(slot),
        component_id: card.component_id,
        revision: String(card.revision),
        spec_id: frame.spec_id,
        content_version: frame.content_version,
    })}`;

// What the section shows of a card with `facts`, or null when it shows
// nothing: no rows, no lead and no source line.
const shownCard = (
    { id, position, savedTitle }: { id: string; position: number; savedTitle?: string },
    facts: CardFacts,
    csvHref: string | null,
): ShareChartData | null => {
    const table = chartTableOf(facts);
    const sourceLine = sourceLineOf(
        facts.sources.map(({ name, licence }) => ({ name, license: licenceOf(licence) })),
        { computed: facts.computed },
    );

    if (!table && !facts.lead && !sourceLine) {
        return null;
    }

    const title = savedTitle?.trim() || facts.title.trim() || `Card ${position}`;
    const shown = {
        id,
        title,
        caption: facts.measure?.trim() || title,
        lead: facts.lead,
        sourceLine,
    };

    return table
        ? {
              ...shown,
              ...table,
              csvHref,
              fileNote: csvHref && !facts.rowsCoverFile ? FILE_NOTE : null,
          }
        : {
              ...shown,
              rows: [],
              totalRows: 0,
              shownWindow: null,
              window: null,
              seriesHeading: facts.seriesHeading,
              periodHeading: 'Year',
              csvHref: null,
              fileNote: null,
          };
};

// The data cards `view`'s Studio draws, with their place among them (from 1).
const disclosedCards = (view: SharedView): { widget: Widget; position: number }[] =>
    dataCardsOf(view.saved).map((widget, index) => ({ widget, position: index + 1 }));

/**
 * The data section of a snapshot or conversation share's page, from the
 * view the page hands its Studio (`readRecordView`): every data card the
 * Studio draws with values (`cardFactsOf`), in page order. A slotted card
 * links to its CSV pinned to the record's card and the frame its read served
 * (`frames`); a stored card has no slot and no link. A card the page could
 * not draw holds no values and is left out, as are a note and a card with
 * nothing to show. A card whose facts cannot be read, such as a stored card
 * with malformed data, is logged as `share_chart_data_failed` and left out,
 * so the others stand. Pure apart from that log: it makes no reads.
 */
export const disclosureOfView = (
    record: ShareRecord,
    view: SharedView,
    frames: Readonly<Record<string, FrameRef>>,
): ShareChartData[] =>
    withRowBudget(
        disclosedCards(view).flatMap(({ widget, position }) => {
            let facts: CardFacts | null;

            try {
                facts = cardFactsOf(widget);
            } catch (error) {
                console.error('share_chart_data_failed', {
                    share: record.id,
                    card: widget.id,
                    error: String(error),
                });

                return [];
            }

            if (!facts) {
                return [];
            }

            const slot = view.slots[widget.id];
            const target = slot === undefined ? null : slotTargetOf(record, slot);
            const frame = frames[widget.id];
            const csvHref =
                target && frame
                    ? shareCsvHref(record.id, target.slot, { card: target.card, frame })
                    : null;

            return (
                shownCard(
                    { id: widget.id, position, savedTitle: view.saved.titles?.[widget.id] },
                    facts,
                    csvHref,
                ) ?? []
            );
        }),
    );

/**
 * The data section of a live share's page: each slotted data card its
 * Studio draws, read through the loader's cache (`cachedCardLoad`, keyed by
 * `live`), in page order, its CSV link pinned to the card and frame the read
 * drew. The page waits `deadlineMs` for the reads; a read not done by then
 * is left out and runs on to fill the cache until `fillMs` after the batch
 * started, under `waitUntil`. A card whose read fails, is refused or is
 * late is logged as `share_chart_data_unavailable`, with dfo-apis' code and
 * status. The section is extra to the page, so
 * any other error is logged as `share_chart_data_failed` and gives no
 * cards.
 */
export const liveDisclosure = async (
    backend: SharesBackend,
    record: ShareRecord,
    view: SharedView,
    {
        deadlineMs = LIVE_DEADLINE_MS,
        fillMs = Math.max(deadlineMs, FILL_DEADLINE_MS),
        waitUntil,
    }: {
        deadlineMs?: number;
        fillMs?: number;
        waitUntil?: (pending: Promise<unknown>) => void;
    } = {},
): Promise<ShareChartData[]> => {
    try {
        const items = disclosedCards(view).flatMap(({ widget, position }) => {
            const slot = view.slots[widget.id];
            const target = slot === undefined ? null : slotTargetOf(record, slot);

            return target ? [{ held: widget, position, target }] : [];
        });
        const logged = ({ held }: (typeof items)[number], load: CardLoad) => {
            if (load.state === 'unavailable' || load.state === 'refused') {
                console.warn('share_chart_data_unavailable', {
                    share: record.id,
                    card: held.id,
                    code: load.code,
                    status: load.status,
                });
            }
        };
        const loads = await loadCards(
            items,
            ({ held, target }, signal) =>
                cachedCardLoad({ ...backend, signal }, record.id, target, held),
            { deadlineMs, fillMs, waitUntil, lateLoad: logged },
        );

        return withRowBudget(
            items.flatMap((item, index) => {
                const load = loads[index];

                if (!load) {
                    return [];
                }

                logged(item, load);

                if (load.state !== 'drawn') {
                    return [];
                }

                const { held, position, target } = item;
                const csvHref = load.frame
                    ? shareCsvHref(record.id, target.slot, {
                          card: load.target.card,
                          frame: load.frame,
                      })
                    : null;

                return (
                    shownCard(
                        { id: held.id, position, savedTitle: view.saved.titles?.[held.id] },
                        load.facts,
                        csvHref,
                    ) ?? []
                );
            }),
        );
    } catch (error) {
        console.error('share_chart_data_failed', { share: record.id, error: String(error) });

        return [];
    }
};

/**
 * Read a live share's slots into the cache its page's data section reads,
 * for a share just made. A snapshot's section reads nothing from the cache,
 * so a snapshot is left alone. Run after the response; it never throws, and
 * a failure is logged as `share_chart_data_warm_failed`.
 */
export const warmShareChartData = async (deps: SlotDeps, shareId: string): Promise<void> => {
    try {
        const record = await readShare(deps.shares, shareId);

        if (record?.mode !== 'live' || record.kind === 'search') {
            return;
        }

        // A live share's view makes no reads: its cards stay held.
        const { view } = await readRecordView(deps, record);

        await liveDisclosure(deps.shares, record, view, { deadlineMs: WARM_DEADLINE_MS });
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

const NO_STORE = { 'Cache-Control': 'no-store' };

const notFound = (code: string, detail: string): Response =>
    problem({ status: 404, code, detail, retryable: false, headers: NO_STORE });

// Whether a snapshot share's record holds `pin`'s card in slot `slot`. A
// snapshot's slots keep their cards, so a pin of another card is one no
// read could serve. A live slot can move to a newer revision than its
// record names, so a live share's pin is left to dfo-apis.
const snapshotHoldsPin = (record: ShareRecord, slot: number, pin: SlotPin): boolean => {
    const target = slotTargetOf(record, slot);

    return (
        target !== null &&
        target.card.component_id === pin.card.component_id &&
        target.card.revision === pin.card.revision
    );
};

// The refusals the CSV route answers under dfo-apis' own status, as the
// Library's does: the share download's, and 410.
const PASSED_REFUSALS: readonly ProblemStatus[] = [...REQUEST_REFUSALS, 410];

// A pinned card's load as the CSV route answers it, or null for one that
// draws rows, whose file the route serves.
const pinnedLoadResponse = (load: CardLoad): Response | null => {
    switch (load.state) {
        case 'refused':
            return PASSED_REFUSALS.some((status) => status === load.status)
                ? readFailureResponse(load)
                : notFound('not_found', 'The card has no data file to serve.');
        case 'unavailable':
            return readFailureResponse(load);
        case 'absent':
            return notFound('not_found', 'The card has no data file to serve.');
        case 'drawn':
            return load.facts.rows.length
                ? null
                : notFound('not_found', 'The card has no data file to serve.');
    }
};

// What a pinned request is refused with before its file is read, or null:
// 404 `not_found` for a share dfo-apis does not have or a slot its page does
// not draw, 404 `frame_not_served` for a snapshot whose slot holds another
// card, and the answer `pinnedLoadResponse` gives the card's load on the pin.
const pinRefusal = async (
    shares: SharesBackend,
    shareId: string,
    slot: number,
    pin: SlotPin,
): Promise<Response | null> => {
    const record = await readShare(shares, shareId);

    if (!record) {
        return notFound('not_found', 'There is no such shared card.');
    }

    if (record.mode === 'snapshot' && !snapshotHoldsPin(record, slot, pin)) {
        return notFound('frame_not_served', 'The share does not serve this card on this frame.');
    }

    const held = pageCards(record).find((card) => card.slot === slot)?.held;

    if (!held) {
        return notFound('not_found', 'There is no such shared card.');
    }

    return pinnedLoadResponse(
        await cachedCardLoad(shares, shareId, { slot, card: pin.card, frame: pin.frame }, held, {
            named: true,
        }),
    );
};

/**
 * `GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]`:
 * the data file of slot `n` of share `id`, dfo-apis' unbundled CSV export of
 * the slot. With all four pin values, as the page's link names them, the
 * file is that card's on that frame, so it holds the table's rows. A pinned
 * request first reads the share record (`readShare`) and loads the
 * card on its pin (`cachedCardLoad` with a read that names the pin), as the
 * Library's CSV route does: 404 `not_found` for a share dfo-apis does not
 * have, a slot the page does not draw, or a card that draws no rows on the
 * pin, and 404 `frame_not_served` for a snapshot whose slot holds another
 * card than the pin's. Without a pin the file is on the frame the slot serves
 * (the newest for a live share, the pinned one for a snapshot). A failed read
 * answers as the Library's route does (`readFailureResponse`): dfo-apis'
 * 400, 404, 410 and 422 under their own status, 429 with its `Retry-After`,
 * and 502 for any other fault. A missing or malformed `slot`, or a partial
 * or malformed pin, is 400 `request_invalid`. The file's `Link` header names
 * the share's page as the address to cite, on the origin `request` was sent
 * to (`citeOrigin`).
 */
export const shareCsvResponse = async (
    deps: SlotDeps,
    shareId: string,
    request: Request,
): Promise<Response> => {
    const query = new URL(request.url).searchParams;
    const slot = slotOfQuery(query.get('slot'));
    const pinned = slotPinOfQuery(query);

    if (slot === null) {
        return requestInvalidProblem('Name the card with slot, a whole number from 1.');
    }

    if (!pinned) {
        return requestInvalidProblem(
            'Pin the file with component_id, revision, spec_id and content_version, or with none.',
        );
    }

    const { pin } = pinned;
    const shares = { ...deps.shares, signal: AbortSignal.timeout(EXPORT_DEADLINE_MS) };

    try {
        const refusal = pin ? await pinRefusal(shares, shareId, slot, pin) : null;

        if (refusal) {
            return refusal;
        }

        const upstream = await readSlotFile(shares, shareId, slot, {
            format: 'csv',
            bundle: 'false',
            pin,
        });
        // Read whole first, so a file cut off at the call's deadline answers
        // an error, not a short file.
        const file = await bodyBytes(upstream);
        const headers = new Headers({
            'Content-Type': upstream.headers.get('content-type') ?? 'text/csv; charset=utf-8',
            'Cache-Control': 'no-store',
            Link: `<${new URL(sharePath(shareId), citeOrigin(request)).href}>; rel="cite-as"`,
        });
        const disposition = upstream.headers.get('content-disposition');

        if (disposition) {
            headers.set('Content-Disposition', disposition);
        }

        return new Response(file, { headers });
    } catch (error) {
        if (!isReadFailure(error)) {
            throw error;
        }

        return readFailureResponse(error);
    }
};
