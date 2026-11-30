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

import type { ShareRecord, SlotPin } from '../chat/apisShares.ts';
import type { Widget } from '../chat/widgets.ts';
import { type CardFacts, cardFactsOf } from '../share/cardFacts.ts';
import {
    type CardDisclosure,
    cardDisclosureOf,
    type CardDownload,
    type DisclosedCard,
    pinnedCsvHref,
} from '../share/cardDisclosure.ts';
import { cachedSlotCheck } from '../share/cachedReads.ts';
import { servedPin } from '../share/servedCard.ts';
import { dataCardsOf, type ReadView } from './liveCards.ts';
import { slotDataResponse, type SlotDeps } from './slotCards.ts';

/** One data card of a share's page as `cardDisclosureOf` shows it, with
 *  its data download where it has a pinned CSV link. */
export type ShareChartData = CardDisclosure & { download: CardDownload | null };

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
const disclosedCards = (view: ReadView): { widget: Widget; position: number }[] =>
    dataCardsOf(view.saved).map((widget, index) => ({ widget, position: index + 1 }));

// The slot of card `id`, with its address pinned to the card and frame it
// was drawn from (`ReadView.served`), or null for a card with no slot or no
// such read.
const slotOf = (record: ShareRecord, view: ReadView, id: string): DisclosedCard['slot'] => {
    const reference = view.served[id];

    return reference
        ? {
              address: {
                  shareId: record.id,
                  cardId: id,
                  slot: reference.slot,
                  live: reference.mode === 'live',
                  pin: servedPin(reference),
              },
              csv: csvRouteOf(record.id, reference.slot),
          }
        : null;
};

/**
 * The data section of a share's page, from the view the page hands its
 * Studio (`readRecordView`, with `readLive`): every data card the Studio
 * draws with values (`cardFactsOf`), in page order, as `cardDisclosureOf`
 * shows it under the title the share saved for it, else its own, else
 * "Card <n>". A slotted card links to its CSV pinned to the card and frame
 * it was drawn from (`ReadView.served`), and its download reads the same pinned rows
 * through the share's data route; a stored card has no slot, no link and no
 * download. A card
 * the page could not draw holds no values and is left out, as are a note and
 * a card with nothing to show. A card whose facts cannot be read, such as a
 * stored card with malformed data, is logged as `share_chart_data_failed`
 * and left out, so the others stand. Pure apart from that log: it makes no
 * reads.
 */
export const disclosureOfView = (record: ShareRecord, view: ReadView): ShareChartData[] => {
    const handed = disclosedCards(view).flatMap(({ widget, position }) => {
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
                      kind: widget.kind,
                      card: {
                          id: widget.id,
                          facts,
                          savedTitle: view.saved.titles?.[widget.id],
                          fallbackTitle: `Card ${position}`,
                          slot: slotOf(record, view, widget.id),
                      },
                  },
              ]
            : [];
    });

    return cardDisclosureOf(handed.map(({ card }) => card)).map((data) => ({
        ...data,
        download: data.address
            ? { kind: handed[data.index].kind, ref: data.address.pin.card, shared: data.address }
            : null,
    }));
};

/**
 * `GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]`:
 * the share's data route (`slotDataResponse`) for slot `n` of share `id`, as an
 * unbundled CSV read whole before it is served, so a file cut off at the
 * call's deadline answers an error. The slot must be one the share shows a
 * card from, a card share's first card alone, and the four pin values, as
 * the page's link names them, must match that card, checked through the
 * share's cache entries (`cachedSlotCheck`) under the call's export
 * deadline. Every refusal answers as `slotDataResponse` gives it, 404
 * `not_found` for a missing or malformed `slot`, or one the share does not
 * show, among them. A served file keeps dfo-apis'
 * name, is not stored, since an unpinned file follows what the slot serves,
 * and its `Link` header names the address `citeAs` answers: the share's one
 * citable address (`citableAddressOf` in src/lib/library/citableAddress.ts).
 * `citeAs` is called once the request passes `slotDataResponse`'s own
 * checks, as the file's reads start, so the two reads run at once, a
 * finished file waits at most for the lookup's deadline, and a refused
 * request reads no address. It answers without rejecting, since a refusal
 * from dfo-apis leaves its answer unread.
 */
export const shareCsvAlias = async (
    deps: SlotDeps,
    shareId: string,
    request: Request,
    citeAs: () => Promise<string>,
): Promise<Response> => {
    let citation: Promise<string> | undefined;
    const query = new URL(request.url).searchParams;
    const fileQuery = new URLSearchParams(query);

    fileQuery.set('format', 'csv');
    fileQuery.set('bundle', 'false');

    const file = await slotDataResponse(deps, shareId, fileQuery, cachedSlotCheck(shareId), {
        whole: true,
        onAccepted: () => {
            citation = citeAs();
        },
    });

    if (!file.ok || !citation) {
        return file;
    }

    const headers = new Headers(file.headers);

    if (!headers.has('content-type')) {
        headers.set('Content-Type', 'text/csv; charset=utf-8');
    }

    headers.set('Link', `<${await citation}>; rel="cite-as"`);

    return new Response(file.body, { headers });
};
