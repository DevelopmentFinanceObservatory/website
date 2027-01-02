/**
 * The More Info panel's view of a card. A described card's view answers
 * four questions in order: what the card shows and what its measure means,
 * what to keep in mind, where the data comes from, and how to cite it. A
 * quotient or share card opens with what it divides by what. The card's own
 * steps sit last, collapsed, as a rail of verbs and objects. A legacy card's
 * view (`infoPanel.ts`) is labelled blocks of rows and sentences. Both are
 * plain data, so the logic stays here, where `node --test` reaches it.
 *
 * A described view shows each fact once and no row whose value is 0, None or
 * Unknown. Identifiers stay in the download bundle.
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

/** One source. `url` is an outside page; `page` is the source's dcid, whose
 *  page on this site (/data/sources/<dcid>) the name links to. `lookup`
 *  names a source whose name and outside page the panel reads from the
 *  graph's documentation on open; a described source has none, since its
 *  description already holds both. */
export type PanelSource = {
    key: string;
    name: string;
    url: string | null;
    page: string | null;
    meta: string | null;
    lookup: string | null;
};

/** A labelled block: rows of a label and a value, then sentences. */
export type PanelBlock = { key: string; label: string | null; rows: PanelRow[]; items: string[] };

/** An indicator of a legacy card, with its id and description where a
 *  reader can use them. */
export type PanelIndicator = {
    key: string;
    name: string;
    id: string | null;
    description: string | null;
};

/** The view of a card that carries no description. */
export type LegacyView = {
    kind: 'legacy';
    // How current the card's data is (`slotLineOf`).
    live: string | null;
    citation: string | null;
    sources: PanelSource[];
    blocks: PanelBlock[];
    indicators: PanelIndicator[];
};

/** A value the card shows or is fixed to, by name, with its definition
 *  where the graph holds one, and the publisher's codes for the series
 *  that hold a value the card draws, where it has any. */
export type PanelTerm = {
    key: string;
    name: string;
    definition: string | null;
    codes: SourceCodeGroups | null;
};

/** Values by name under one label, either those the card draws on a
 *  dimension ("Shows", or the dimension's name when several list theirs) or
 *  "Within", the defined values its version is fixed to. */
export type PanelTerms = { key: string; label: string; terms: PanelTerm[] };

/** The offer to add a snapshot link to the citation, made to the card's
 *  owner while the citation names none. `note` is a sentence before it, for a
 *  live card, whose link can show new numbers later. */
export type PanelLinkOffer = { note: string | null };

/** The citation in two forms: `short`, the description's own line, and
 *  `full`, the reference-list form, each naming the snapshot link when the
 *  card is cited from one. `offer` is null for anyone but the
 *  card's owner, and once the citation names a snapshot. */
export type PanelCite = { short: string; full: string; offer: PanelLinkOffer | null };

/** A page on this site that says how a source's data is processed. */
export type PanelSourcePage = { key: string; name: string; page: string };

/** One step on the card's rail: a verb and its object ("Get" · "Gross
 *  national income"), and the composer's sentence for it as the detail one
 *  click away, null when the row says it all. A step whose operation the
 *  panel cannot name has no verb, and its sentence is the object.
 *  `givesCard` marks the last step, which draws the card. */
export type PanelStep = {
    key: string;
    verb: string | null;
    object: string;
    detail: string | null;
    givesCard: boolean;
};

/** How the card was made: its own steps, a sentence when they are unknown,
 *  and the pages of its documented sources. */
export type PanelMade = { steps: PanelStep[]; notes: string[]; pages: PanelSourcePage[] };

/** What a computed card divides by what, by its inputs' labels. */
export type PanelCalculation = { numerator: string; denominator: string };

/** A described card's view. `live` is a short line under the title saying
 *  the card is drawn live from current data. `calculation` is a quotient or
 *  share card's numerator over its denominator, shown first. `measure` is
 *  present only when the measure has a definition. `codes` are the publisher's
 *  codes for the series the card draws, null when it has none or names them
 *  on each value it shows. `sources` are the sources
 *  the card credits. `inputs` names the versions a computed card read when
 *  no calculation names them, and is empty otherwise. `from` closes a
 *  computed card's sources. `made` is null when there is nothing to tell. */
export type DescribedView = {
    kind: 'described';
    title: string;
    live: string | null;
    calculation: PanelCalculation | null;
    measure: { label: string; definition: string } | null;
    codes: SourceCodeGroups | null;
    rows: PanelRow[];
    // How recent the card's data is (`recencyRows`).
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

/** Reads a description's `null` members against its gaps. A `null` with its
 *  path in `gaps` is unknown, and a `null` without is none. */
export type Gaps = {
    unknown: (path: string) => boolean;
    /** Whether the thing at `path` has a name to show. One whose `label` is in
     *  `gaps` is served with its id for a label. */
    named: (path: string) => boolean;
};

export const gapsOf = (description: Description): Gaps => {
    const gaps = new Set(description.gaps);

    return {
        unknown: (path) => gaps.has(path),
        named: (path) => !gaps.has(`${path}.label`),
    };
};

/** A property's name as a plural label: "sector" reads "Sectors", "flow
 *  type" "Flow types", "country" "Countries". */
export const pluralLabel = (name: string): string => {
    const plural = /[^aeiou]y$/.test(name)
        ? `${name.slice(0, -1)}ies`
        : /(s|x|z|ch|sh)$/.test(name)
          ? `${name}es`
          : `${name}s`;

    return capitalise(plural);
};

// One unit on both sides of a quotient, meaning the same variable or the
// same dcid, currency and price basis.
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

// A unit's price basis and whose prices deflated it, where the unit says and its
// `label` does not: "constant 2024 prices, donor prices". The API's own labels
// state them ("Constant 2024 US dollars, donor prices").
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

// One side of a composed unit, its price basis in brackets so the words stay
// with their side: "Nigerian naira (constant 2024 prices, donor prices)". A
// denominator is one of its unit, so its `value` is 1.
const sideWords = (side: UnitSide, value?: number): string => {
    if ('stat_var' in side) {
        return side.label;
    }

    const label = shownUnit(side.label, value) ?? side.label;
    const prices = priceWords(side, label);

    return prices ? `${label} (${prices})` : label;
};

/** A unit in words: its label with its price basis ("US dollars, constant
 *  2021 prices") and whose prices deflated it where the unit says ("Nigerian
 *  naira, constant 2024 prices, donor prices"), a composed unit's sides with
 *  each price basis in brackets ("US dollars (constant 2021 prices) per
 *  population"), or "Ratio" for a unit divided by itself. */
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

/** The licence of the description's source at `index` in words: as
 *  recorded, "licence unknown" for a `null` its gaps name, "no licence" for
 *  one they do not, and null when the source does not say. */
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

/** The dcid a source's `documentation` route names, whose page on this site
 *  is /data/sources/<dcid>: the route's path after the documentation door,
 *  each segment decoded. Null for a route outside that door or one that
 *  does not decode. */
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
        // A malformed escape.
        return null;
    }
};

/** A source's name with its publisher first ("OECD Creditor Reporting
 *  System"), unless the name already holds the publisher's. */
export const publisherFirst = (label: string, publisher: string | null | undefined): string =>
    publisher && !label.toLowerCase().includes(publisher.toLowerCase())
        ? `${publisher} ${label}`
        : label;

/** Whether a source entry is a computed version's input, which names the
 *  content version it read, where a credited source names none. */
export const isInputSource = (source: { content_version?: unknown }): boolean =>
    source.content_version !== undefined;

/** Where it comes from: each source the card credits by its publisher and
 *  name, linked to the page of the source its document describes, then its
 *  licence as recorded. A computed version's inputs are no credit and stay
 *  out (`inputsOf`). */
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

/** What a computed card's calculation used: each input version by name, once.
 *  A card whose sources list no input takes those its citation names. */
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

/** The span a description says its card draws: the drawn period, else the
 *  period it covers. A card saved before the platform stated period fields
 *  shows it as its period row (`periodRow`). */
export const describedSpan = (description: Description): Span | null =>
    description.about.drawn?.period ?? description.about.period ?? null;

/** How many values the card draws on each dimension that does not list
 *  them (a card stored without them, or one drawing more than 50),
 *  then the card's period and the unit, each only when known. The period
 *  row reads the card's period fields (`periodRow`), the window the
 *  platform resolved, which can start before the first value the
 *  description's drawn span counts. A card saved before the platform stated
 *  them shows `saved`: the description's span, or the window the card was
 *  saved with when the description states none (`infoPanel.ts`
 *  `cardPeriodRow`). */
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

// The publisher that issues a provenance's codes: the publisher of the
// source the description credits under that provenance, else its name.
// Null when no source is that provenance, as with a computed card's codes,
// whose sources are its inputs.
const publisherOf =
    (description: Description) =>
    (provenance: string): string | null => {
        const source = description.sources.find((entry) => entry.ref === provenance);

        return source ? (source.publisher ?? source.label) : null;
    };

// A list of codes grouped by publisher, as Get Data names them.
const codesOf = (
    description: Description,
    codes: readonly DescriptionSourceCode[] | undefined,
): SourceCodeGroups | null => groupSourceCodes(codes ?? [], publisherOf(description));

// Whether the unit, or a side of a composed one, is not known by name.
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

// The values the card lists by name: those it draws on each dimension that
// lists them all, then the values its version is fixed to that carry a
// definition.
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

/** What the card shows, by name. These are the values it draws on each
 *  dimension that lists them all, under "Shows" when one dimension does and
 *  under each dimension's name when several do. Then what it is within, the
 *  values its version is fixed to that carry a definition. */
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

// The card's own codes that no value it draws and lists carries, so a card whose
// values name some of their codes still names the rest once.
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

// How many values are estimates or provisional, unless a caveat of that kind
// already says so.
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

// How many of the card's series reach the latest period, when some do not.
// The total is the series it draws, or for a version the series it holds.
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

/** What to keep in mind: each caveat's sentence, then how many values are
 *  estimates and how many provisional when the description counts some and
 *  no caveat of that kind says so, how many series reach the latest period
 *  when some do not, and a sentence when the unit is unknown. */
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

/** A calendar date (`2026-09-28`) as a reference list writes it: "28
 *  September 2026". Other text stays as it is. */
export const dateWords = (date: string): string => {
    const parsed = calendarDate(date);

    return parsed ? DATE.format(parsed) : date;
};

/** The calendar date (`2026-10-12`) a moment falls on in UTC, the day every
 *  date in a citation is given in. */
export const utcDay = (moment: Date | string): string =>
    new Date(moment).toISOString().slice(0, 10);

/** The day a snapshot is of: when its slot began to show the card. Null when
 *  the share's history does not say, so the citation gives no date.
 *  The day the share was made is no stand-in: a live share made a snapshot
 *  later serves newer data. */
export const snapshotAsOfOf = (snapshot: { servedAt?: string } | undefined): string | null => {
    const at = snapshot?.servedAt;

    return at && !Number.isNaN(Date.parse(at)) ? utcDay(at) : null;
};

// The day a card's data was read from its sources, or null when its
// description states no calendar date.
const dataReadOn = ({ cite }: { cite: Pick<Description['cite'], 'retrieved'> }): Date | null =>
    cite.retrieved ? calendarDate(cite.retrieved) : null;

/** How recent a described card's data is, in the rows an older card has: the
 *  last period it reaches, then the day it was read from its sources. Each is left out when the description states
 *  none. */
export const recencyRows = (description: Description): PanelRow[] => {
    const { latest_period: latest } = description.freshness;
    const read = dataReadOn(description);

    return [
        ...(latest ? [{ label: 'Data through', value: lastPoint(latest) }] : []),
        ...(read ? [{ label: 'Last refreshed', value: DATE.format(read) }] : []),
    ];
};

const LIVE_NOTE = 'A live link can show new numbers later.';

/** The citation's short form, the description's line, and its
 *  reference-list form, `{text}. "{title}" [dataset].` and then a date. Cited
 *  from an address, a snapshot share's (`snapshotUrl`) or a live page's
 *  (`pageUrl`), both forms name it, and the date is the day the reader opens
 *  it (`retrievedOn`), as `Retrieved {date} from {url}.`. The address is
 *  followed by `(data as of {date})`, the day the card's data was read from its
 *  sources (`cite.retrieved`), left out when that is not known. A snapshot's
 *  gives `(snapshot, data as of {date})`, else `(snapshot of {date})`, the day
 *  it began to show the card (`snapshotAsOf`), or `(snapshot)` when neither is
 *  known.
 *  With no address the date is the day the data was read, as
 *  `Retrieved {date}.`, left out when the description states none. Only the
 *  card's owner (`canShare`), who can make a snapshot, is offered one while
 *  the citation names none. A citation with no author (`text` empty) gives its
 *  quoted title in place of both, and one with no title is `{text} [dataset]`.
 *  It reads the description's `cite` and `rendering` alone, so a citation the
 *  Library stored cites through it too. */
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

    // A citation that names no author (`text` empty) is its title alone.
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

// A step of the source's own pipeline, which its page tells.
const SOURCE_STEP = 'source_step';

// The gaps that say the card's own steps are unknown: the whole list, or
// the version's.
const STEP_GAPS = ['steps', 'steps.version'];
// The gap that says the source pipeline's steps are unknown. The source's page
// tells those, so the panel mentions it only when it has no step to list.
const PIPELINE_GAP = 'steps.source_pipeline';
const STEPS_UNKNOWN = 'The steps behind these figures are not known.';

// The card's own steps. An input without a name is left out of its step, whose
// sentence then says what it did.
const ownSteps = (description: Description): ServedStep[] => {
    const { named } = gapsOf(description);

    return (description.steps ?? [])
        .filter((step) => step.op !== SOURCE_STEP)
        .map((step) => (named(`steps.${step.id}.input`) ? step : { ...step, input: undefined }));
};

// The operations that divide one step's values by another's.
const DIVIDING_OPS = new Set(['quotient', 'share']);

/** What one dividing step divides by what: the labels of the inputs its
 *  numerator and denominator retrieve. Null for a step whose sides do not
 *  both name an input, as when a side is another step's result, and one
 *  whose sides name the same input, a share of a total whose narrowing the
 *  labels do not carry, which would read as a thing over itself. */
const sidesOf = (step: ServedStep, steps: ServedStep[]): PanelCalculation | null => {
    const inputLabel = (id: string): string | null =>
        steps.find((other) => other.id === id)?.input?.label ?? null;
    const numerator = step.inputs && inputLabel(step.inputs.numerator);
    const denominator = step.inputs && inputLabel(step.inputs.denominator);

    return numerator && denominator && numerator !== denominator
        ? { numerator, denominator }
        : null;
};

/** What a quotient or share card divides by what (`sidesOf`), when one
 *  dividing step makes it. Null for a card with no such step, and for one
 *  with several, whose figure no single pair of inputs states. */
export const calculationOf = (description: Description): PanelCalculation | null => {
    const steps = ownSteps(description);
    const dividing = steps.filter((step) => DIVIDING_OPS.has(step.op));

    return dividing.length === 1 ? sidesOf(dividing[0], steps) : null;
};

// A step as a verb and its object, or null for an operation the panel
// cannot name. A retrieval says all its sentence says. The selection that
// draws the card is shown by the years it draws. A division names its own
// sides, and reads its sentence when it cannot (`sidesOf`).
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

/** The card's own steps as rail rows, in order, the last one marked as the
 *  step that draws the card. */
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

/** How the card was made: the steps that are the card's own, a sentence
 *  when its steps are unknown, and a link to each documented source's
 *  page. */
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

/** Whether a description is of a computed version, or of a card drawn from
 *  one: by its `describes.kind`, by a `cite.id` in the `ops_` family, or by
 *  the `cite.inputs` a v2 calculation lists, whose id is a `spec_` like any
 *  dataset's. It takes the members as saved, so the card face asks without
 *  reading the whole description. */
export const isComputedBy = (kind: unknown, citeId: unknown, citeInputs: unknown): boolean =>
    kind === 'computed_version' ||
    (typeof citeId === 'string' && citeId.startsWith('ops_')) ||
    (Array.isArray(citeInputs) && citeInputs.length > 0);

/** Whether the description is of a computed version, or of a card drawn
 *  from one (`isComputedBy`). */
export const isComputed = (description: Description): boolean =>
    isComputedBy(description.describes.kind, description.cite.id, description.cite.inputs);

const COMPUTED_BY = 'Computed by the Development Finance Observatory.';

export type PanelOptions = {
    // The UTC day the reader opens the card (`2026-10-12`), which the full citation gives as the day they retrieved the
    // address it names.
    retrievedOn: string;
    // The link of the snapshot share the card is shown on, which the full
    // citation names.
    snapshotUrl?: string | null;
    // The day that snapshot began to show the card (`2026-09-28`), when known,
    // which a card whose description states no read date gives.
    snapshotAsOf?: string | null;
    // The address of the live page the card is cited from, which both
    // forms name. A snapshot's link (`snapshotUrl`) takes its place.
    pageUrl?: string | null;
    // Whether the viewer owns the card and can share it, so is told how to
    // get a link to cite.
    canShare?: boolean;
    // What the slot a share draws the card from says of how current its data
    // is (`slotLineOf`).
    slotLine?: string | null;
    // The card's period fields, which the period row reads (`periodRow`).
    period?: CardPeriod;
    // The span a card saved without period fields shows (`infoPanel.ts`
    // `cardPeriodRow`); the description's own span when absent.
    savedSpan?: { start: string; end: string; grain?: string } | null;
};

/** The panel's view of a described card. It makes no request: every name,
 *  link and figure comes from the description. */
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
        // A calculation already names its inputs.
        inputs: calculation ? [] : inputsOf(description),
        cite: citeForms(description, { retrievedOn, snapshotUrl, snapshotAsOf, canShare }),
        made: madeOf(description),
    };
};
