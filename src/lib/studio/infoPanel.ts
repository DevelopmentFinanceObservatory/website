/** A card from before descriptions existed renders the legacy view from its `CardInfo`. */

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

// A `spec_` or `ops_` id names the card's frame, a sum of indicators, which no reader can look up.
const isFrameId = (id: string): boolean => /^(dcid:)?(spec|ops)_/.test(id);

// The engine ships a machine string when it has no prose ("md=Count_Person,mp=amount,…").
const readable = (text: string): boolean => !!text && !/^[a-z_]+=/.test(text);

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

const percent = (share: number): string => {
    const value = share * 100;

    if (value > 0 && value < 0.05) {
        return '<0.1%';
    }

    return `${value < 10 ? Number(value.toFixed(1)) : Math.round(value)}%`;
};

const span = ({ start, end }: HeldPeriod): string => (start === end ? start : `${start} to ${end}`);

/** A period held back shows nothing. */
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

// Each stored description object is read once, since several components read it on every render. A
// saved description is never mutated after it loads.
const readByObject = new WeakMap<object, Description | undefined>();

/** A saved conversation or share card has whatever JSON was saved, so it is read again. Undefined
 *  when the reader refuses it, and the card shows the legacy view. */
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

/** The warnings of a card's version, less those the card words itself as a caveat or a gap
 *  (`leftOut`), matched by code. Where several share a code and the card words some as they were
 *  sent, the others stay, since they are about something else. An overlap comes first, since a long
 *  list folds its last notes. */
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

export const sourceKey = (entry: Pick<PanelSource, 'name' | 'page' | 'lookup'>): string =>
    entry.page ?? entry.lookup ?? entry.name;

export type CardSourceEntry = {
    key: string;
    name: string;
    page: string | null;
    url: string | null;
    licence: string | null;
};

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

/** Logs each saved card whose description the reader refuses, once per card revision. A canvas
 *  calls it as it loads, since `cardDescription` falls back without a word. */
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

export const cardPeriodRow = (info: CardInfo): ReturnType<typeof periodRow> =>
    periodRow(info, savedSpan(info));

const savedSpan = (info: CardInfo): { start: string; end: string; grain?: string } | null => {
    const description = cardDescription(info);

    return (description && describedSpan(description)) ?? info.years;
};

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

/** `servedAt` is the moment the data dates from. `limited` is a network that has made today's
 *  shares. `refused` is a card dfo-apis refuses, or one with withdrawn data behind it, which a
 *  second try meets again. */
export type CiteLink =
    { id: string; servedAt?: string } | { refusal: 'failed' | 'limited' | 'refused' };

export const CITE_REFUSAL_TEXT = {
    failed: 'Could not make a link. Try again.',
    limited: "This network has made today's links. Try again tomorrow.",
    refused: 'This card cannot be shared as it stands, so it has no link to cite.',
} as const;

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

export const citeLinkKey = (widget: Widget): string => {
    const ref = 'ref' in widget ? widget.ref : undefined;
    const frame = 'frame' in widget ? widget.frame : undefined;

    return [
        widget.id,
        ref ? `${ref.component_id}@${ref.revision}` : '',
        frame ? `${frame.spec_id}@${frame.content_version}` : '',
    ].join('|');
};

/** Returns the link already being made for `key`, so a second ask in flight makes no second public
 *  share. Once it settles, another ask makes a new one, which is how a failed link is tried
 *  again. */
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
