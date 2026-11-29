/**
 * The values each data card of a share draws, for the data section of its
 * page (`/s/<id>`) and the page's CSV route (`/s/<id>/data.csv`). The
 * section is server HTML, so a reader without JavaScript, or a program that
 * fetches the page, reads each card's values, which the Studio canvas draws
 * only in the browser for a live share (src/lib/studio/liveCards.ts
 * withholds the numbers the stored copy showed at mint).
 *
 * The section discloses the data cards the page's Studio draws
 * (`dataCardsOf` over the view the page hands it), from the view itself
 * (`disclosureOfView`): the cards its page drew from their slots, on the
 * frames a snapshot's record pins or the frames a live share's slots serve
 * (read through the loader's cache), and the stored cards its payload keeps.
 * The section makes no reads of its own and states what the Studio states.
 * A live card the page could not draw is filled in the browser and left out
 * of the section. Each slotted card's CSV link names the card and frame its
 * table was drawn on, so the file holds the table's rows. A key number
 * with a change holds more in its file than in its table, the periods the
 * change compares, and its note beside the link says so (`rowsCoverFile`).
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
import type { Widget } from '../chat/widgets.ts';
import { type CardFacts, cardFactsOf } from '../share/cardFacts.ts';
import {
    type CardDisclosure,
    cardDisclosureOf,
    type DisclosedCard,
    pinnedCsvHref,
} from '../share/cardDisclosure.ts';
import {
    cachedCardLoad,
    type CardLoad,
    isReadFailure,
    slotTargetOf,
    snapshotHoldsPin,
} from '../share/cardLoad.ts';
import { EXPORT_DEADLINE_MS } from '../share/readBudgets.ts';
import { problem, requestInvalidProblem } from '../proxy/problem.ts';
import { dataCardsOf, type SharedView } from './liveCards.ts';
import {
    pageCards,
    PASSED_REFUSALS,
    readFailureResponse,
    slotOfQuery,
    slotPinOfQuery,
    type SlotDeps,
} from './slotCards.ts';

/** One data card of a share's page as `cardDisclosureOf` shows it, with its
 *  measure under the name `ShareData` captions its table by. */
export type ShareChartData = CardDisclosure & { caption: string };

/** The address of share `shareId`'s page. */
export const sharePath = (shareId: string): string => `/s/${encodeURIComponent(shareId)}`;

// The CSV route of share `shareId`'s slot `slot`, before its pin.
const csvRouteOf = (shareId: string, slot: number) => ({
    path: `${sharePath(shareId)}/data.csv`,
    query: { slot: String(slot) },
});

/** The CSV route's address for slot `slot` of share `shareId`, pinned to
 *  `pin`'s card and frame. */
export const shareCsvHref = (shareId: string, slot: number, pin: SlotPin): string => {
    const { path, query } = csvRouteOf(shareId, slot);

    return pinnedCsvHref(path, query, pin);
};

// The data cards `view`'s Studio draws, with their place among them (from 1).
const disclosedCards = (view: SharedView): { widget: Widget; position: number }[] =>
    dataCardsOf(view.saved).map((widget, index) => ({ widget, position: index + 1 }));

// The slot of card `id`, with its address pinned to the card and frame its
// read served (`served`), or null for a card with no slot or no such read.
const slotOf = (
    record: ShareRecord,
    view: SharedView,
    served: Readonly<Record<string, SlotPin>>,
    id: string,
): DisclosedCard['slot'] => {
    const slot = view.slots[id];
    const pin = served[id];

    return slot !== undefined && pin
        ? {
              address: {
                  shareId: record.id,
                  cardId: id,
                  slot,
                  live: record.mode === 'live',
                  pin,
              },
              csv: csvRouteOf(record.id, slot),
          }
        : null;
};

/**
 * The data section of a share's page, from the view the page hands its
 * Studio (`readRecordView`, with `readLive`): every data card the Studio
 * draws with values (`cardFactsOf`), in page order, as `cardDisclosureOf`
 * shows it under the title the share saved for it, else its own, else
 * "Card <n>". A slotted card links to its CSV pinned to the card and frame
 * its read served (`served`); a stored card has no slot and no link. A card
 * the page could not draw holds no values and is left out, as are a note and
 * a card with nothing to show. A card whose facts cannot be read, such as a
 * stored card with malformed data, is logged as `share_chart_data_failed`
 * and left out, so the others stand. Pure apart from that log: it makes no
 * reads.
 */
export const disclosureOfView = (
    record: ShareRecord,
    view: SharedView,
    served: Readonly<Record<string, SlotPin>>,
): ShareChartData[] =>
    cardDisclosureOf(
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

            return facts
                ? [
                      {
                          id: widget.id,
                          facts,
                          savedTitle: view.saved.titles?.[widget.id],
                          fallbackTitle: `Card ${position}`,
                          slot: slotOf(record, view, served, widget.id),
                      },
                  ]
                : [];
        }),
    ).map((card) => ({ ...card, caption: card.measure }));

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

    if (record.mode === 'snapshot' && !snapshotHoldsPin(slotTargetOf(record, slot), pin)) {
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
 * file is that card's on that frame, so it holds the table's rows. A
 * pinned request first reads the share record (`readShare`) and loads the
 * card on its pin (`cachedCardLoad` with a read that names the pin): 404 `not_found` for a share dfo-apis does not
 * have, a slot the page does not draw, or a card that draws no rows on the
 * pin, and 404 `frame_not_served` for a snapshot whose slot holds another
 * card than the pin's. Without a pin the file is on the frame the slot serves
 * (the newest for a live share, the pinned one for a snapshot). A failed read
 * answers as `readFailureResponse` maps it: dfo-apis'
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
