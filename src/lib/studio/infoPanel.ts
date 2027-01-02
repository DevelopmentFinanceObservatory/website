/**
 * Which view the More Info panel shows. A card that carries a description
 * renders it (`describedPanel`). A card without one, which covers cards
 * issued before descriptions existed and conversations saved with them,
 * renders the legacy view from its `CardInfo`.
 */

import type { CardInfo, CardSource, Widget } from '../chat/widgets.ts';
import type { Warning } from '../search/v2/types.ts';
import { isOverlap, warningSentences, warningsOf } from '../search/v2/warnings.ts';
import { CARDS_REFUSED_CODE, DATA_WITHDRAWN_CODE } from '../components/refusedCards.ts';
import { readDescription, type Description } from './description.ts';
import {
    describedPanel,
    describedSpan,
    type LegacyView,
    type PanelBlock,
    type PanelOptions,
    type PanelSource,
    type PanelView,
    sourceEntries,
} from './descriptionBlocks.ts';
import { lastPoint, periodRow } from './period.ts';
import { warnDescriptionRefused } from './payload.ts';
import type { ShareMint } from './shareDialog.ts';
import { shownUnit } from './statFace.ts';
import type { HeldPeriod } from './wire.ts';

// A `spec_` or `ops_` id names the card's own frame, a sum of indicators,
// which no reader can look up.
const isFrameId = (id: string): boolean => /^(dcid:)?(spec|ops)_/.test(id);

// The engine ships a machine string when it has no prose ("md=Count_Person,mp=amount,…").
const readable = (text: string): boolean => !!text && !/^[a-z_]+=/.test(text);

// The sources a legacy card cites: its list, or the one source a card saved
// before its sources were recorded kept.
export const legacySources = (info: CardInfo): CardSource[] =>
    info.sources ??
    (info.sourceId && info.sourceName
        ? [
              {
                  id: info.sourceId,
                  name: info.sourceName,
                  licence: info.licence,
                  url: null,
                  retrieved: null,
              },
          ]
        : []);

// A share as a percentage: one decimal below 10%, whole above, "<0.1%" under.
const percent = (share: number): string => {
    const value = share * 100;

    if (value > 0 && value < 0.05) {
        return '<0.1%';
    }

    return `${value < 10 ? Number(value.toFixed(1)) : Math.round(value)}%`;
};

const span = ({ start, end }: HeldPeriod): string => (start === end ? start : `${start} to ${end}`);

/** One label per served held period; a period held back shows nothing.
 *  "2025 partial: 0.1% of 2024 value reported", or for a projection
 *  "Reported to 2025 · projected 2026 to 2030". */
export const heldLabels = (
    held: readonly HeldPeriod[] | undefined,
    dataThrough: string | null,
): string[] =>
    (held ?? [])
        .filter((entry) => entry.served)
        .map((entry) => {
            if (entry.status === 'projected') {
                return dataThrough
                    ? `Reported to ${dataThrough} · projected ${span(entry)}`
                    : `Projected ${span(entry)}`;
            }

            if (entry.share === null || !entry.against) {
                return `${span(entry)} partial`;
            }

            const noun = entry.basis === 'series' ? 'series' : 'value';

            return `${span(entry)} partial: ${percent(entry.share)} of ${entry.against} ${noun} reported`;
        });

/**
 * The legacy view: how current the data is (`slotLine`), the citation, every source (whose graph name and link
 * the panel looks up by id on open), the years, indicator count, unit and
 * freshness, the warnings of its version, what the card's data leaves out,
 * then each indicator a saved card holds, with its id and description where a
 * reader can use them.
 */
export const legacyPanel = (info: CardInfo, slotLine: string | null = null): LegacyView => {
    const when = cardPeriodRow(info);
    const facts: PanelBlock = {
        key: 'facts',
        label: null,
        rows: [
            ...(when ? [when] : []),
            { label: 'Indicators', value: String(info.indicatorCount) },
            ...(info.unit ? [{ label: 'Unit', value: shownUnit(info.unit) ?? info.unit }] : []),
            ...(info.dataThrough
                ? [{ label: 'Data through', value: lastPoint(info.dataThrough) }]
                : []),
            ...(info.lastRefreshed ? [{ label: 'Last refreshed', value: info.lastRefreshed }] : []),
        ],
        items: [
            ...heldLabels(info.held, info.dataThrough),
            ...warningSentences(cardWarnings(info)),
        ],
    };
    const leftOut: PanelBlock = {
        key: 'left_out',
        label: 'Left out',
        rows: [],
        items: info.leftOut ?? [],
    };

    return {
        kind: 'legacy',
        live: slotLine,
        citation: info.citation ?? null,
        sources: legacySources(info).map((source) => ({
            key: source.id ?? source.name,
            name: source.name,
            url: source.url,
            page: null,
            meta: `${source.licence ?? 'Licence not stated'}${source.retrieved ? ` · retrieved ${source.retrieved}` : ''}`,
            lookup: source.id,
        })),
        blocks: leftOut.items.length > 0 ? [facts, leftOut] : [facts],
        indicators: (info.indicators ?? []).map((indicator) => ({
            key: indicator.id,
            name: indicator.name,
            id: isFrameId(indicator.id) ? null : indicator.id.replace(/^dcid:/, ''),
            description: readable(indicator.description) ? indicator.description : null,
        })),
    };
};

const readStored = (value: unknown): Description | undefined => {
    const result = readDescription(value);

    return 'description' in result ? result.description : undefined;
};

// Each stored description object read once: the card face, its foot's
// layout and More Info read the same object on every render. A saved
// description is never mutated after it loads.
const readByObject = new WeakMap<object, Description | undefined>();

/** A card's stored description, read again as the panel and card face take
 *  it: a saved conversation or share card holds whatever JSON was
 *  saved. Undefined when the card has none or the reader refuses it, and the
 *  card shows the legacy view. */
export const cardDescription = (info: Pick<CardInfo, 'description'>): Description | undefined => {
    const { description } = info;

    if (typeof description !== 'object' || description === null) {
        return description === undefined ? undefined : readStored(description);
    }

    if (!readByObject.has(description)) {
        readByObject.set(description, readStored(description));
    }

    return readByObject.get(description);
};

/** The warnings of a card's version (`info.warnings`), less those the card
 *  words itself: as a caveat of its description, or without one as a gap
 *  (`leftOut`). A warning is known there by its code. Where several share a
 *  code and the card words some as they were sent, the others stay, since they
 *  are about something else. An overlap comes first, since a list of more than
 *  a few notes folds the last ones. */
export const cardWarnings = (
    info: Pick<CardInfo, 'warnings' | 'description' | 'leftOut' | 'leftOutCodes'>,
): Warning[] => {
    const caveats = cardDescription(info)?.caveats;
    const codes = new Set(caveats?.map(({ kind }) => kind) ?? info.leftOutCodes);
    const texts = new Set(caveats?.map(({ text }) => text) ?? info.leftOut);
    const warnings = warningsOf(info.warnings);
    const isWorded = ({ detail }: Warning) => detail !== undefined && texts.has(detail);
    const wordedAsSent = new Set(warnings.filter(isWorded).map(({ code }) => code));

    return warnings
        .filter(
            (warning) =>
                !codes.has(warning.code) || (wordedAsSent.has(warning.code) && !isWorded(warning)),
        )
        .toSorted((a, b) => Number(isOverlap(b.code)) - Number(isOverlap(a.code)));
};

/** The id a source opens under and is known by across cards and a Library
 *  artifact's stored citations: a described source's documentation page,
 *  else a legacy source's id (`lookup`), else its name. */
export const sourceKey = (entry: Pick<PanelSource, 'name' | 'page' | 'lookup'>): string =>
    entry.page ?? entry.lookup ?? entry.name;

/** One source a card credits: its `sourceKey`, its name, its page on this
 *  site (a described source's dcid), its outside page and its licence. */
export type CardSourceEntry = {
    key: string;
    name: string;
    page: string | null;
    url: string | null;
    licence: string | null;
};

/** The sources `info` credits, as its More Info panel names them: a
 *  described card's credited sources, named publisher first
 *  (`sourceEntries`), else its legacy sources. */
export const cardSources = (info: CardInfo): CardSourceEntry[] => {
    const description = cardDescription(info);

    if (!description) {
        return legacySources(info).map((source) => ({
            key: sourceKey({ page: null, lookup: source.id, name: source.name }),
            name: source.name,
            page: null,
            url: source.url,
            licence: source.licence,
        }));
    }

    return sourceEntries(description).map((entry) => ({
        key: sourceKey(entry),
        name: entry.name,
        page: entry.page,
        url: entry.url,
        licence: entry.meta,
    }));
};

/** Logs each saved card whose description the reader refuses, once per card
 *  revision. A conversation, share or embed canvas calls it as it
 *  loads: `cardDescription` falls back to the legacy view on every render
 *  without a word, so this is where the refusal is seen. */
export const logRefusedDescriptions = (widgets: readonly Widget[]): void => {
    const logged = new Set<string>();

    for (const widget of widgets) {
        if (widget.info?.description === undefined) {
            continue;
        }

        const read = readDescription(widget.info.description);
        const ref = 'ref' in widget ? widget.ref : undefined;
        const revision = ref ? `${ref.component_id}@${ref.revision}` : widget.id;

        if ('refused' in read && !logged.has(revision)) {
            logged.add(revision);
            warnDescriptionRefused(ref?.component_id, ref?.revision, read.refused);
        }
    }
};

/** A card's period row, as Download Data, the legacy panel and the
 *  described panel show it: from its period fields (`periodRow`), or for a
 *  card saved without them, from the span its description draws when the
 *  reader accepts one, else the window it was saved with. */
export const cardPeriodRow = (info: CardInfo): ReturnType<typeof periodRow> =>
    periodRow(info, savedSpan(info));

/** The span a card saved without period fields shows: its description's when
 *  the reader accepts one that states a span, else the window it was saved
 *  with. */
const savedSpan = (info: CardInfo): { start: string; end: string; grain?: string } | null => {
    const description = cardDescription(info);

    return (description && describedSpan(description)) ?? info.years;
};

/** The panel's view of a card: its description when it carries one the
 *  reader accepts, else the legacy view. */
export const panelViewOf = (info: CardInfo, options: PanelOptions): PanelView => {
    const description = cardDescription(info);

    if (!description) {
        return legacyPanel(info, options.slotLine);
    }

    const view = describedPanel(description, {
        ...options,
        period: info,
        savedSpan: savedSpan(info),
    });

    return {
        ...view,
        keepInMind: [
            ...view.keepInMind,
            ...heldLabels(info.held, info.dataThrough),
            ...warningSentences(cardWarnings(info)),
        ],
    };
};

/** What asking for a snapshot link to cite came to: the snapshot share's
 *  id and the moment its data dates from when known, or why there is none.
 *  `limited` is a network that has made today's shares, which a second try
 *  today meets again; `refused` is a card dfo-apis refuses, or one with
 *  withdrawn data behind it, which a second try meets again; `failed` is
 *  anything else. */
export type CiteLink =
    { id: string; servedAt?: string } | { refusal: 'failed' | 'limited' | 'refused' };

/** What each refusal of a snapshot link says. */
export const CITE_REFUSAL_TEXT = {
    failed: 'Could not make a link. Try again.',
    limited: "This network has made today's links. Try again tomorrow.",
    refused: 'This card cannot be shared as it stands, so it has no link to cite.',
} as const;

/** The citation's snapshot link from the share made for it. */
export const citeLinkOf = (mint: ShareMint): CiteLink => {
    if ('id' in mint) {
        const id = mint.shareCode ?? mint.id;

        return mint.servedAt ? { id, servedAt: mint.servedAt } : { id };
    }

    switch (mint.refusal.code) {
        case 'share_limit':
            return { refusal: 'limited' };
        case CARDS_REFUSED_CODE:
        case DATA_WITHDRAWN_CODE:
            return { refusal: 'refused' };
        default:
            return { refusal: 'failed' };
    }
};

/** What a snapshot link made to cite a card is kept under for the session:
 *  the card's id, the component revision it draws and the frame version its
 *  data comes from. A card edited or drawn from new data since its link was
 *  made has another key, so it gets a link of its own. */
export const citeLinkKey = (widget: Widget): string => {
    const ref = 'ref' in widget ? widget.ref : undefined;
    const frame = 'frame' in widget ? widget.frame : undefined;

    return [
        widget.id,
        ref ? `${ref.component_id}@${ref.revision}` : '',
        frame ? `${frame.spec_id}@${frame.content_version}` : '',
    ].join('|');
};

/** Makes the snapshot link to cite the card kept under `key` (`citeLinkKey`),
 *  or hands back the one already being made for it. A second ask while the
 *  first is in flight, from the same panel or from More Info opened again,
 *  makes no second public share. Once the first settles, another ask makes a
 *  new one, which is how a failed link is tried again. A snapshot that could
 *  not be built or saved (`make` throws) settles as a failed link. */
export const citeLinkOnce = (
    inFlight: Map<string, Promise<CiteLink>>,
    key: string,
    make: () => Promise<CiteLink>,
): Promise<CiteLink> => {
    const running = inFlight.get(key);

    if (running) {
        return running;
    }

    const made = (async () => make())()
        .catch((error: unknown): CiteLink => {
            console.warn('Studio: a cite link could not be made', { key, error });

            return { refusal: 'failed' };
        })
        .finally(() => inFlight.delete(key));

    inFlight.set(key, made);

    return made;
};
