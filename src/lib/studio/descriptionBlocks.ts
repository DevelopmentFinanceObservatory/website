/**
 * The More Info panel's view of a card as plain data, so the logic runs under `node --test`. A
 * described card's view shows each fact once, and no row whose value is 0, None or Unknown.
 */

import type {
    Description,
    DescriptionSourceCode,
    DescriptionUnit,
    DrawnValue,
    ServedStep,
    SimpleUnit,
    Span,
    UnitSide,
} from './description.ts';
import { capitalise } from '../capitalise.ts';
import { groupSourceCodes, type SourceCodeGroups } from '../sourceCodes.ts';
import { shortDateText } from '../sources/updateDates.ts';
import { type CardPeriod, formatPeriod, formatWindow, lastPoint, periodRow } from './period.ts';
import { shownUnit } from './statFace.ts';

export type PanelRow = { label: string; value: string };

/** `page` is the source's dcid, whose page on this site the name links to. `lookup` is set for a
 *  source whose name and outside page the panel reads from the graph's documentation on open. */
export type PanelSource = {
    key: string;
    name: string;
    url: string | null;
    page: string | null;
    meta: string | null;
    lookup: string | null;
};

export type PanelBlock = { key: string; label: string | null; rows: PanelRow[]; items: string[] };

export type PanelIndicator = {
    key: string;
    name: string;
    id: string | null;
    description: string | null;
};

export type LegacyView = {
    kind: 'legacy';
    live: string | null;
    citation: string | null;
    sources: PanelSource[];
    blocks: PanelBlock[];
    indicators: PanelIndicator[];
};

export type PanelTerm = {
    key: string;
    name: string;
    definition: string | null;
    codes: SourceCodeGroups | null;
};

export type PanelTerms = { key: string; label: string; terms: PanelTerm[] };

/** `note` is for a live card, whose link can show new numbers later. */
export type PanelLinkOffer = { note: string | null };

/** `offer` is null for anyone but the card's owner, and once the citation names a snapshot. */
export type PanelCite = { short: string; full: string; offer: PanelLinkOffer | null };

export type PanelSourcePage = { key: string; name: string; page: string };

/** `verb` is null for a step whose operation the panel cannot name. */
export type PanelStep = {
    key: string;
    verb: string | null;
    object: string;
    detail: string | null;
    givesCard: boolean;
};

export type PanelMade = { steps: PanelStep[]; notes: string[]; pages: PanelSourcePage[] };

export type PanelCalculation = { numerator: string; denominator: string };

/** `inputs` is empty when a calculation names the versions. */
export type DescribedView = {
    kind: 'described';
    title: string;
    live: string | null;
    calculation: PanelCalculation | null;
    measure: { label: string; definition: string } | null;
    codes: SourceCodeGroups | null;
    rows: PanelRow[];
    recency: PanelRow[];
    terms: PanelTerms[];
    keepInMind: string[];
    from: string | null;
    sources: PanelSource[];
    inputs: string[];
    cite: PanelCite;
    made: PanelMade | null;
};

export type PanelView = LegacyView | DescribedView;

/** A `null` member with its path in `gaps` is unknown, and a `null` without is none. */
export type Gaps = {
    unknown: (path: string) => boolean;
    /** A thing whose `label` is in `gaps` is served with its id for a label. */
    named: (path: string) => boolean;
};

export const gapsOf = (description: Description): Gaps => {
    const gaps = new Set(description.gaps);

    return {
        unknown: (path) => gaps.has(path),
        named: (path) => !gaps.has(`${path}.label`),
    };
};

export const pluralLabel = (name: string): string => {
    const plural = /[^aeiou]y$/.test(name)
        ? `${name.slice(0, -1)}ies`
        : /(s|x|z|ch|sh)$/.test(name)
          ? `${name}es`
          : `${name}s`;

    return capitalise(plural);
};

// The same variable, or the same dcid, currency and price basis.
const sameSide = (left: UnitSide, right: UnitSide): boolean => {
    if ('stat_var' in left || 'stat_var' in right) {
        return 'stat_var' in left && 'stat_var' in right && left.stat_var === right.stat_var;
    }

    const identity = (unit: SimpleUnit): string =>
        JSON.stringify([
            unit.ref,
            unit.currency,
            unit.prices,
            unit.base_year,
            unit.deflation_basis,
        ]);

    return identity(left) === identity(right);
};

// Left out where the unit's `label` already states them, as the API's labels do.
const priceWords = (unit: SimpleUnit, label: string): string => {
    const named = label.toLowerCase();

    return [
        unit.prices &&
            !named.includes(unit.prices) &&
            (unit.prices === 'constant' && unit.base_year !== undefined
                ? `constant ${unit.base_year} prices`
                : `${unit.prices} prices`),
        unit.prices &&
            unit.deflation_basis &&
            !named.includes(`${unit.deflation_basis} prices`) &&
            `${unit.deflation_basis} prices`,
    ]
        .filter(Boolean)
        .join(', ');
};

// The price basis is in brackets so the words stay with their side. A denominator is one of its
// unit, so its `value` is 1.
const sideWords = (side: UnitSide, value?: number): string => {
    if ('stat_var' in side) {
        return side.label;
    }

    const label = shownUnit(side.label, value) ?? side.label;
    const prices = priceWords(side, label);

    return prices ? `${label} (${prices})` : label;
};

/** A unit divided by itself reads "Ratio". */
export const unitWords = (unit: DescriptionUnit): string => {
    if ('numerator' in unit) {
        return sameSide(unit.numerator, unit.denominator)
            ? 'Ratio'
            : `${sideWords(unit.numerator)} per ${sideWords(unit.denominator, 1)}`;
    }

    const label = shownUnit(unit.label) ?? unit.label;
    const prices = priceWords(unit, label);

    return prices ? `${label}, ${prices}` : label;
};

/** "licence unknown" for a `null` its gaps name, "no licence" for one they do not. */
export const licenceWords = (
    description: Description,
    index: number,
    gaps: Gaps,
): string | null => {
    const licence = description.sources[index]?.licence;

    if (licence === undefined) {
        return null;
    }

    if (licence === null) {
        return gaps.unknown(`sources.${index}.licence`) ? 'licence unknown' : 'no licence';
    }

    return licence;
};

const DOCUMENTATION_ROUTE = '/api/graph/documentation/';
const DOCUMENTATION_V2_ROUTE = '/v2/graph/node/detail?';
const GRAPH_ID = /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/;

/** The dcid a source's `documentation` route names, or null for another route or one that does not
 *  decode. */
export const documentedSource = (documentation: string | undefined): string | null => {
    if (documentation?.startsWith(DOCUMENTATION_V2_ROUTE)) {
        const ids = new URLSearchParams(documentation.slice(DOCUMENTATION_V2_ROUTE.length)).getAll(
            'id',
        );
        const id = ids[0];

        return ids.length === 1 && id && GRAPH_ID.test(id) ? id : null;
    }

    if (!documentation?.startsWith(DOCUMENTATION_ROUTE)) {
        return null;
    }

    try {
        const dcid = documentation
            .slice(DOCUMENTATION_ROUTE.length)
            .split('/')
            .map(decodeURIComponent)
            .join('/');

        return dcid || null;
    } catch {
        return null;
    }
};

export const publisherFirst = (label: string, publisher: string | null | undefined): string =>
    publisher && !label.toLowerCase().includes(publisher.toLowerCase())
        ? `${publisher} ${label}`
        : label;

/** A computed version's input names the content version it read, where a credited source names
 *  none. */
export const isInputSource = (source: { content_version?: unknown }): boolean =>
    source.content_version !== undefined;

export const sourceEntries = (description: Description): PanelSource[] => {
    const entries = description.sources.flatMap((source, index) =>
        isInputSource(source)
            ? []
            : [
                  {
                      key: `${source.ref ?? source.label}#${index}`,
                      name: publisherFirst(source.label, source.publisher),
                      url: null,
                      page: documentedSource(source.documentation),
                      meta: typeof source.licence === 'string' ? source.licence : null,
                      lookup: null,
                  },
              ],
    );

    // Two series can cite one source, which would read as a repeat.
    return entries.filter(
        (entry, index) =>
            entries.findIndex(
                ({ name, page, meta }) =>
                    name === entry.name && page === entry.page && meta === entry.meta,
            ) === index,
    );
};

/** A card whose sources list no input takes those its citation names. */
export const inputsOf = (description: Description): string[] => {
    const { named } = gapsOf(description);
    const { sources, cite } = description;
    const listed = sources.some(isInputSource)
        ? sources.map((source, index) =>
              isInputSource(source) && named(`sources.${index}`) ? source.label : null,
          )
        : (cite.inputs ?? []).map(({ label }, index) =>
              named(`cite.inputs.${index}`) ? label : null,
          );

    return [...new Set(listed.filter((label) => label != null))];
};

export const describedSpan = (description: Description): Span | null =>
    description.about.drawn?.period ?? description.about.period ?? null;

/** Counts only the dimensions that do not list their values. The period row reads the window the
 *  platform resolved, which can start before the description's drawn span; a card saved before the
 *  platform stated it shows `saved`. */
export const aboutRows = (
    description: Description,
    period: CardPeriod = {},
    saved: { start: string; end: string; grain?: string } | null = describedSpan(description),
): PanelRow[] => {
    const { about } = description;
    const { named } = gapsOf(description);
    const when = periodRow(period, saved);

    return [
        ...(about.drawn?.dimensions ?? []).flatMap(({ property, count, values }, index) =>
            values || !count || !named(`about.drawn.dimensions.${index}.property`)
                ? []
                : [{ label: pluralLabel(property.label), value: String(count) }],
        ),
        ...(when ? [when] : []),
        ...(about.unit && !unitUnknown(description)
            ? [{ label: 'Unit', value: unitWords(about.unit) }]
            : []),
    ];
};

const publisherOf =
    (description: Description) =>
    (provenance: string): string | null => {
        const source = description.sources.find((entry) => entry.ref === provenance);

        return source ? (source.publisher ?? source.label) : null;
    };

const codesOf = (
    description: Description,
    codes: readonly DescriptionSourceCode[] | undefined,
): SourceCodeGroups | null => groupSourceCodes(codes ?? [], publisherOf(description));

const unitUnknown = (description: Description): boolean => {
    const { unknown, named } = gapsOf(description);

    return description.about.unit
        ? !['about.unit', 'about.unit.numerator', 'about.unit.denominator'].every(named)
        : unknown('about.unit');
};

const termOf =
    (description: Description) =>
    (value: DrawnValue, index: number): PanelTerm => ({
        key: `${value.ref}#${index}`,
        name: value.label,
        definition: value.definition ?? null,
        codes: codesOf(description, value.source_codes),
    });

const shownValues = (description: Description) => {
    const { about } = description;
    const drawn = (about.drawn?.dimensions ?? [])
        .map((dimension, index) => ({
            ...dimension,
            named: gapsOf(description).named(`about.drawn.dimensions.${index}.property`),
        }))
        .filter(({ values }) => values && values.length > 0);
    const defined = (about.fixed ?? [])
        .filter((_, index) => gapsOf(description).named(`about.fixed.${index}.value`))
        .map(({ value }) => value)
        .filter((value) => value.definition !== undefined);

    return { drawn, defined };
};

/** The values drawn go under "Shows" when one dimension lists them all, and under each dimension's
 *  name when several do. */
export const termLists = (description: Description): PanelTerms[] => {
    const { drawn: listed, defined } = shownValues(description);
    const drawn = listed.map(({ property, named, values = [] }): PanelTerms => ({
        key: `drawn:${property.ref}`,
        label: listed.length > 1 && named ? pluralLabel(property.label) : 'Shows',
        terms: values.map(termOf(description)),
    }));

    return [
        ...drawn,
        ...(defined.length
            ? [{ key: 'within', label: 'Within', terms: defined.map(termOf(description)) }]
            : []),
    ];
};

// The card's codes that no listed value has, so a card whose values name some of their codes names
// the rest once.
const unlistedCodes = (description: Description): SourceCodeGroups | null => {
    const carried = new Set(
        shownValues(description)
            .drawn.flatMap(({ values = [] }) => values)
            .flatMap((value) =>
                (value.source_codes ?? []).map(({ provenance, code }) => `${provenance}\n${code}`),
            ),
    );

    return codesOf(
        description,
        (description.about.source_codes ?? []).filter(
            ({ provenance, code }) => !carried.has(`${provenance}\n${code}`),
        ),
    );
};

const UNIT_UNKNOWN = 'The unit is not known.';

const countLine = (
    description: Description,
    kind: 'estimated' | 'provisional',
    count: number | null | undefined,
): string[] => {
    if (!count || description.caveats.some((caveat) => caveat.kind === kind)) {
        return [];
    }

    const noun = kind === 'estimated' ? 'an estimate' : 'provisional';
    const nouns = kind === 'estimated' ? 'estimates' : 'provisional';

    return [count === 1 ? `1 value is ${noun}.` : `${count} values are ${nouns}.`];
};

// The total is the series the card draws, or for a version the series it has.
const reachLine = (description: Description): string[] => {
    const { about, freshness } = description;
    const total = about.drawn?.series ?? about.series;
    const reaching = freshness.series_reaching_it;
    const latest = freshness.latest_period;

    if (typeof total !== 'number' || typeof reaching !== 'number' || !latest || reaching >= total) {
        return [];
    }

    return [
        `${reaching} of ${total} series ${reaching === 1 ? 'reaches' : 'reach'} ${formatPeriod(latest)}.`,
    ];
};

/** A count is left out when a caveat of that kind says so. */
export const keepInMind = (description: Description): string[] => {
    return [
        ...description.caveats.map((caveat) => caveat.text),
        ...countLine(description, 'estimated', description.freshness.estimated_values),
        ...countLine(description, 'provisional', description.freshness.provisional_values),
        ...reachLine(description),
        ...(unitUnknown(description) ? [UNIT_UNKNOWN] : []),
    ];
};

const DATE = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
});

const calendarDate = (date: string): Date | null => {
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null;

    return parsed && !Number.isNaN(parsed.getTime()) ? parsed : null;
};

export const dateWords = (date: string): string => {
    const parsed = calendarDate(date);

    return parsed ? DATE.format(parsed) : date;
};

export const utcDay = (moment: Date | string): string =>
    new Date(moment).toISOString().slice(0, 10);

/** The day a snapshot's slot began to show the card, or null when the share's history does not say.
 *  The day the share was made is no stand-in: a live share made a snapshot later serves newer
 *  data. */
export const snapshotAsOfOf = (snapshot: { servedAt?: string } | undefined): string | null => {
    const at = snapshot?.servedAt;

    return at && !Number.isNaN(Date.parse(at)) ? utcDay(at) : null;
};

const dataReadOn = ({ cite }: { cite: Pick<Description['cite'], 'retrieved'> }): Date | null =>
    cite.retrieved ? calendarDate(cite.retrieved) : null;

export const recencyRows = (description: Description): PanelRow[] => {
    const { latest_period: latest } = description.freshness;
    const read = dataReadOn(description);

    return [
        ...(latest ? [{ label: 'Data through', value: lastPoint(latest) }] : []),
        ...(read ? [{ label: 'Last refreshed', value: DATE.format(read) }] : []),
    ];
};

const LIVE_NOTE = 'A live link can show new numbers later.';

/** The citation's short and reference-list forms. Cited from an address (`snapshotUrl`, else
 *  `pageUrl`), both name it, and the date is the day the reader opens it. With no address, the date
 *  is the day the data was read from its sources (`cite.retrieved`). Only the card's owner
 *  (`canShare`) can make a snapshot, so only the owner is offered one. It reads `cite` and
 *  `rendering` alone, so a citation the Library stored cites through it too. */
export const citeForms = (
    description: {
        cite: Pick<Description['cite'], 'text' | 'title' | 'retrieved'>;
        rendering?: Description['rendering'];
    },
    {
        retrievedOn,
        snapshotUrl = null,
        snapshotAsOf = null,
        pageUrl = null,
        canShare = false,
    }: PanelOptions,
): PanelCite => {
    const { cite } = description;
    const read = dataReadOn(description);
    const dataDay = read && `data as of ${shortDateText(read)}`;
    const madeOn = snapshotAsOf ? calendarDate(snapshotAsOf) : null;
    const snapshot = dataDay
        ? `snapshot, ${dataDay}`
        : madeOn
          ? `snapshot of ${shortDateText(madeOn)}`
          : 'snapshot';
    const url = snapshotUrl || pageUrl;
    const note = snapshotUrl ? snapshot : dataDay;
    const dated = url
        ? ` Retrieved ${dateWords(retrievedOn)} from ${url}${note ? ` (${note})` : ''}.`
        : read
          ? ` Retrieved ${DATE.format(read)}.`
          : '';

    const lead = cite.text || `"${cite.title}"`;
    const named = cite.title ? `${cite.text}. "${cite.title}"` : cite.text;
    const work = cite.text ? `${named} [dataset]` : lead;

    return {
        short: url ? `${lead}. ${url}` : lead,
        full: `${work}.${dated}`,
        offer:
            canShare && !snapshotUrl
                ? { note: description.rendering === 'live' ? LIVE_NOTE : null }
                : null,
    };
};

const SOURCE_STEP = 'source_step';

// The gaps that say the card's steps are unknown: the whole list, or the version's.
const STEP_GAPS = ['steps', 'steps.version'];
const PIPELINE_GAP = 'steps.source_pipeline';
const STEPS_UNKNOWN = 'The steps behind these figures are not known.';

// An input without a name is left out of its step, whose sentence then says what it did.
const ownSteps = (description: Description): ServedStep[] => {
    const { named } = gapsOf(description);

    return (description.steps ?? [])
        .filter((step) => step.op !== SOURCE_STEP)
        .map((step) => (named(`steps.${step.id}.input`) ? step : { ...step, input: undefined }));
};

const DIVIDING_OPS = new Set(['quotient', 'share']);

/** Null when both sides name the same input: a share of a total whose narrowing the labels leave
 *  out would read as a thing over itself. */
const sidesOf = (step: ServedStep, steps: ServedStep[]): PanelCalculation | null => {
    const inputLabel = (id: string): string | null =>
        steps.find((other) => other.id === id)?.input?.label ?? null;
    const numerator = step.inputs && inputLabel(step.inputs.numerator);
    const denominator = step.inputs && inputLabel(step.inputs.denominator);

    return numerator && denominator && numerator !== denominator
        ? { numerator, denominator }
        : null;
};

/** Null for several dividing steps, whose figure no single pair of inputs states. */
export const calculationOf = (description: Description): PanelCalculation | null => {
    const steps = ownSteps(description);
    const dividing = steps.filter((step) => DIVIDING_OPS.has(step.op));

    return dividing.length === 1 ? sidesOf(dividing[0], steps) : null;
};

// The selection that draws the card is shown by the years it draws.
const stepRow = (
    step: ServedStep,
    description: Description,
    steps: ServedStep[],
): Pick<PanelStep, 'verb' | 'object' | 'detail'> | null => {
    const { about } = description;
    const period = about.drawn?.period ?? about.period;

    switch (step.op) {
        case 'retrieve':
            return step.input ? { verb: 'Get', object: step.input.label, detail: null } : null;
        case 'select': {
            const object = period ? formatWindow(period) : step.input?.label;

            return object ? { verb: 'Show', object, detail: step.text } : null;
        }
        case 'quotient': {
            const sides = sidesOf(step, steps);

            return sides
                ? {
                      verb: 'Divide',
                      object: `${sides.numerator} ÷ ${sides.denominator}`,
                      detail: step.text,
                  }
                : null;
        }
        case 'share': {
            const sides = sidesOf(step, steps);

            return sides
                ? {
                      verb: 'Share',
                      object: `${sides.numerator} of ${sides.denominator}`,
                      detail: step.text,
                  }
                : null;
        }
        default:
            return null;
    }
};

export const stepRows = (description: Description): PanelStep[] => {
    const steps = ownSteps(description);

    return steps.map((step, index) => ({
        key: step.id,
        ...(stepRow(step, description, steps) ?? {
            verb: null,
            object: step.text,
            detail: null,
        }),
        givesCard: index === steps.length - 1,
    }));
};

export const madeOf = (description: Description): PanelMade | null => {
    const gaps = gapsOf(description);
    const steps = stepRows(description);
    const unknown =
        STEP_GAPS.some(gaps.unknown) || (steps.length === 0 && gaps.unknown(PIPELINE_GAP));
    const made: PanelMade = {
        steps,
        notes: unknown ? [STEPS_UNKNOWN] : [],
        pages: sourceEntries(description).flatMap(({ key, name, page }) =>
            page ? [{ key, name: `How ${name} data is processed`, page }] : [],
        ),
    };

    return made.steps.length || made.notes.length || made.pages.length ? made : null;
};

/** A v2 calculation is known by its `cite.inputs`, since its `cite.id` is a `spec_` like any
 *  dataset's. The members are as saved. */
export const isComputedBy = (kind: unknown, citeId: unknown, citeInputs: unknown): boolean =>
    kind === 'computed_version' ||
    (typeof citeId === 'string' && citeId.startsWith('ops_')) ||
    (Array.isArray(citeInputs) && citeInputs.length > 0);

export const isComputed = (description: Description): boolean =>
    isComputedBy(description.describes.kind, description.cite.id, description.cite.inputs);

const COMPUTED_BY = 'Computed by the Development Finance Observatory.';

export type PanelOptions = {
    retrievedOn: string;
    // The link of the snapshot share the card is shown on.
    snapshotUrl?: string | null;
    // The day that snapshot began to show the card, used when the description states no read date.
    snapshotAsOf?: string | null;
    pageUrl?: string | null;
    canShare?: boolean;
    slotLine?: string | null;
    period?: CardPeriod;
    // The span a card saved without period fields shows, by default the description's.
    savedSpan?: { start: string; end: string; grain?: string } | null;
};

/** It makes no request: every name, link and figure comes from the description. */
export const describedPanel = (
    description: Description,
    {
        retrievedOn,
        snapshotUrl = null,
        snapshotAsOf = null,
        canShare = false,
        slotLine = null,
        period = {},
        savedSpan,
    }: PanelOptions,
): DescribedView => {
    const { measure } = description.about;
    const calculation = calculationOf(description);
    const terms = termLists(description);
    return {
        kind: 'described',
        title: description.title,
        live: slotLine,
        calculation,
        measure: measure?.definition
            ? { label: capitalise(measure.label), definition: measure.definition }
            : null,
        codes: unlistedCodes(description),
        rows: aboutRows(description, period, savedSpan ?? describedSpan(description)),
        recency: recencyRows(description),
        terms,
        keepInMind: keepInMind(description),
        from: isComputed(description) ? COMPUTED_BY : null,
        sources: sourceEntries(description),
        inputs: calculation ? [] : inputsOf(description),
        cite: citeForms(description, { retrievedOn, snapshotUrl, snapshotAsOf, canShare }),
        made: madeOf(description),
    };
};
