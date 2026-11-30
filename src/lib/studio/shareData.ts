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
import { cachedPinCheck } from '../library/chartData.ts';
import { dataCardsOf, type SharedView } from './liveCards.ts';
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
 * its read served (`served`), and its download reads the same pinned rows
 * through the share's data route; a stored card has no slot, no link and no
 * download. A card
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
): ShareChartData[] => {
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
                          slot: slotOf(record, view, served, widget.id),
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
 * `GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]`:
 * the share's data route (`slotDataResponse`) for slot `n` of share `id`, as an
 * unbundled CSV read whole before it is served, so a file cut off at the
 * call's deadline answers an error. The four pin values, as the page's link
 * names them, are checked against every card the share's page draws from a
 * slot, through the share's cache entries (`cachedPinCheck` over `page`),
 * under the call's export deadline. Every
 * refusal answers as `slotDataResponse` gives it, 404 `not_found` for a
 * missing or malformed `slot` among them. A served file keeps dfo-apis'
 * name, is not stored, since an unpinned file follows what the slot serves,
 * and its `Link` header names the share's page as the address to cite, on
 * the origin `request` was sent to (`citeOrigin`).
 */
export const shareCsvAlias = async (
    deps: SlotDeps,
    shareId: string,
    request: Request,
): Promise<Response> => {
    const query = new URL(request.url).searchParams;
    const fileQuery = new URLSearchParams(query);

    fileQuery.set('format', 'csv');
    fileQuery.set('bundle', 'false');

    const file = await slotDataResponse(deps, shareId, fileQuery, cachedPinCheck(shareId, 'page'), {
        whole: true,
    });

    if (!file.ok) {
        return file;
    }

    const headers = new Headers(file.headers);

    if (!headers.has('content-type')) {
        headers.set('Content-Type', 'text/csv; charset=utf-8');
    }

    headers.set(
        'Link',
        `<${new URL(sharePath(shareId), citeOrigin(request)).href}>; rel="cite-as"`,
    );

    return new Response(file.body, { headers });
};
