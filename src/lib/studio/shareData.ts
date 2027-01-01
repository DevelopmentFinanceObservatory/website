/**
 * The values each data card of a share draws, for the data section of its page (`/s/<id>`) and the
 * page's CSV route (`/s/<id>/data.csv`). The section is server HTML, so a reader without
 * JavaScript, or a program that fetches the page, reads the values that a live share's canvas draws
 * only in the browser.
 *
 * The section makes no reads and states what the page's Studio states. A live card the page could
 * not draw is filled in the browser and left out. Each CSV link names the card and frame its table
 * was drawn on, so the file has the table's rows.
 *
 * Server-only, without a `server-only` import so `node --test` can load it.
 */

import type { ShareRecord } from '../chat/apisShares.ts';
import type { Widget } from '../chat/widgets.ts';
import { type CardFacts, cardFactsOf } from '../share/cardFacts.ts';
import {
    type CardDisclosure,
    cardDisclosureOf,
    type CardDownload,
    type DisclosedCard,
} from '../share/cardDisclosure.ts';
import { cachedSlotCheck } from '../share/cachedReads.ts';
import { servedPin } from '../share/servedCard.ts';
import { dataCardsOf, type ReadView } from './liveCards.ts';
import { slotDataResponse, type SlotDeps } from './slotCards.ts';

export type ShareChartData = CardDisclosure & { download: CardDownload | null };

export const sharePath = (shareId: string): string => `/s/${encodeURIComponent(shareId)}`;

const csvRouteOf = (shareId: string, slot: number) => ({
    path: `${sharePath(shareId)}/data.csv`,
    query: { slot: String(slot) },
});

const disclosedCards = (view: ReadView): { widget: Widget; position: number }[] =>
    dataCardsOf(view.saved).map((widget, index) => ({ widget, position: index + 1 }));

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
 * The data section of a share's page, from the view the page hands its Studio. A stored card has no
 * slot, no link and no download. A card whose facts cannot be read, such as a stored card with
 * malformed data, is logged as `share_chart_data_failed` and left out, so the others stand.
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
 * `GET /s/<id>/data.csv?slot=<n>[&component_id=&revision=&spec_id=&content_version=]`: a shown
 * card's data as an unbundled CSV. It is read whole before it is served, so a file cut off at the
 * call's deadline answers an error. The four pin values, when given, must match the slot's card.
 *
 * A served file is not stored, since an unpinned file follows what the slot serves, and its `Link`
 * header names the address `citeAs` answers. `citeAs` is called once the request passes the checks,
 * as the file's reads start, so a finished file waits at most for the lookup's deadline and a
 * refused request reads no address. It must answer without rejecting, since a refusal from dfo-apis
 * leaves its answer unread.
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
