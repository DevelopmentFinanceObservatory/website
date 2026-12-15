/**
 * What each search surface shows for a v2 part: a display model of labels
 * and actions, which the DataSearchV2 container renders through the
 * existing presentational components (SlotMenu's OptionRow, DepartureList,
 * the DataSearch card and callout markup).
 *
 * Every action is one of the three useSearchRunV2 runs:
 *
 * - `dataset`: route 4 for a dataset's described part (`dataset(index, id)`)
 * - `edit`: route 5 with an `Edit` taken verbatim from the answer
 *   (`edit(index, edit)`)
 * - `ask`: route 4 with a request taken verbatim from the answer
 *   (`ask(request)`)
 *
 * Each entry carries `key`, its action's identity (actionKey): the dataset
 * id, the edit's code or `axis:node`, or the asked text. A callout lists an
 * action once, so its keys are unique; Why rows that would share a key take
 * `#2`, `#3` after it. A no_data part's readings and re-asks sit on its
 * refusal, so every surface reads the part's own alternatives and its
 * refusal's alike (partAlternatives).
 *
 * A declined answer has no part, so its callout offers only asks: a dataset
 * as `ask({ base: id })`, and an edit alternative by its ask alone.
 *
 * No runtime imports, so `node --test` imports it directly.
 */

import type {
    Alternative,
    AlternativeAlternate,
    AlternativeEdit,
    AlternativeMeasure,
    AlternativeNearest,
    AlternativeRelated,
    AlternativeScope,
    Answer,
    AnswerRequest,
    Candidate,
    Edit,
    NextRequest,
    NodeId,
    OptionItem,
    Part,
    PartPreview,
    Refusal,
    SpecId,
    Token,
    Warning,
} from './types.ts';
import type { RowPage } from './run.ts';

/** What a pick does: one of useSearchRunV2's three actions. */
export type ViewAction =
    | { kind: 'dataset'; dataset: SpecId }
    | { kind: 'edit'; edit: Edit }
    | { kind: 'ask'; request: AnswerRequest };

/** One row a surface offers. `meta` and `detail` are OptionRow's lines. */
export type ViewEntry = {
    key: string;
    label: string;
    meta: string | null;
    detail: string | null;
    action: ViewAction;
};

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/** The text an ask asks: the question, the base dataset (with its text
 *  edit), or each part's text with the nodes its entities name, sorted. */
export const askKey = (request: AnswerRequest): string => {
    if ('question' in request) return request.question;
    if ('base' in request) return request.text ? `${request.base}:${request.text}` : request.base;

    return request.parts
        .map((part) => {
            const nodes = (part.entities ?? [])
                .map((entity) => entity.node ?? entity.name ?? entity.text)
                .toSorted();

            return nodes.length > 0 ? `${part.text}|${nodes.join(',')}` : part.text;
        })
        .join(' ; ');
};

/** An action's identity: `dataset:<id>`, `edit:<code or axis:node>` or
 *  `ask:<text>`. `of` names the edit: the code of the assumption or
 *  departure it clears, or the scope option's `axis:node`. */
export const actionKey = (action: ViewAction, of = ''): string => {
    switch (action.kind) {
        case 'dataset':
            return `dataset:${action.dataset}`;
        case 'edit':
            return `edit:${of}`;
        case 'ask':
            return `ask:${askKey(action.request)}`;
    }
};

// ---------------------------------------------------------------------------
// Shared readers
// ---------------------------------------------------------------------------

const countFormat = new Intl.NumberFormat('en-US');
const valueFormat = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

/** "1,284 rows", or "up to 1,284 rows" when the count is not exact; null
 *  for an uncounted one. */
export const rowsText = (rows?: number, exact?: boolean): string | null =>
    typeof rows === 'number'
        ? `${exact === false ? 'up to ' : ''}${countFormat.format(rows)} ${rows === 1 ? 'row' : 'rows'}`
        : null;

/** A part's alternatives with its refusal's after them: a no_data part
 *  holds its readings and re-asks on the refusal. */
export const partAlternatives = (part: Part): Alternative[] => [
    ...(part.alternatives ?? []),
    ...('refusal' in part ? (part.refusal.alternatives ?? []) : []),
];

const ofRelation = <TRelation extends Alternative['relation']>(
    part: Part,
    relation: TRelation,
): Extract<Alternative, { relation: TRelation }>[] =>
    partAlternatives(part).filter(
        (alternative): alternative is Extract<Alternative, { relation: TRelation }> =>
            alternative.relation === relation,
    );

const datasetEntry = (
    alternative:
        AlternativeMeasure | AlternativeRelated | AlternativeNearest | AlternativeAlternate,
    meta: string | null,
    detail: string | null,
): ViewEntry => {
    const action: ViewAction = { kind: 'dataset', dataset: alternative.dataset.id };

    return { key: actionKey(action), label: alternative.label, meta, detail, action };
};

/** An `edit` alternative's action: its edit (route 5) when it has one and
 *  there is a part to edit, else its ask (route 4). Null when it carries
 *  neither. */
const changeAction = (alternative: AlternativeEdit, partless: boolean): ViewAction | null => {
    if (alternative.edit && !partless) return { kind: 'edit', edit: alternative.edit };
    if (alternative.ask) return { kind: 'ask', request: alternative.ask };

    return null;
};

const changeEntry = (alternative: AlternativeEdit, partless = false): ViewEntry | null => {
    const action = changeAction(alternative, partless);

    if (!action) return null;

    return {
        key: actionKey(action, alternative.node ?? alternative.label),
        label: alternative.label,
        meta: null,
        detail: null,
        action,
    };
};

// ---------------------------------------------------------------------------
// Measure menu
// ---------------------------------------------------------------------------

export type MeasureMenu = {
    /** the other measures of this reading, each a dataset */
    measures: ViewEntry[];
    /** related measures, under `relatedTitle` */
    related: ViewEntry[];
    /** "Other indicators in Demographics", null when none are related */
    relatedTitle: string | null;
    /** the readings with data the question nearly matched */
    nearest: ViewEntry[];
    /** the answer held more alternatives than it lists */
    truncated: boolean;
};

/** The measure token's menu: the `measure`, `related` and `nearest`
 *  alternatives, each picked as its dataset. The related title names the
 *  group the first related measure gives as its reason. */
export const measureMenu = (part: Part): MeasureMenu => {
    const related = ofRelation(part, 'related');
    const group = related.find((alternative) => alternative.reason)?.reason ?? null;

    return {
        measures: ofRelation(part, 'measure').map((alternative) =>
            datasetEntry(
                alternative,
                rowsText(alternative.rows, alternative.rows_exact),
                alternative.about ?? null,
            ),
        ),
        related: related.map((alternative) =>
            datasetEntry(alternative, null, alternative.about ?? null),
        ),
        relatedTitle:
            related.length > 0
                ? group
                    ? `Other indicators in ${group}`
                    : 'Other indicators'
                : null,
        nearest: ofRelation(part, 'nearest').map((alternative) =>
            datasetEntry(alternative, null, alternative.sentence ?? null),
        ),
        truncated: part.alternatives_truncated === true,
    };
};

// ---------------------------------------------------------------------------
// Scope options and "Also available"
// ---------------------------------------------------------------------------

/** "2015–2020, 2022": the runs of years an option covers. */
export const yearsText = (years: readonly (readonly [number, number])[] | undefined) =>
    years && years.length > 0
        ? years.map(([start, end]) => (start === end ? `${start}` : `${start}–${end}`)).join(', ')
        : null;

export type ScopeOption = {
    key: string;
    label: string;
    /** the part reads this option now (OptionRow `checked`) */
    active: boolean;
    /** the option holds data for this part; an unavailable one is muted */
    available: boolean;
    /** the availability code, when the option is unavailable */
    reason: string | null;
    years: string | null;
    about: string | null;
    caveats: string[];
    /** the edit a pick posts; null for the active option and for one the
     *  answer offers no edit for */
    action: ViewAction | null;
};

export type ScopeAxis = { axis: string; options: ScopeOption[] };

const scopeKey = (alternative: AlternativeScope) =>
    `${alternative.axis}:${alternative.node ?? alternative.label}`;

const scopeOption = (alternative: AlternativeScope): ScopeOption => {
    const action: ViewAction | null =
        alternative.edit && !alternative.active ? { kind: 'edit', edit: alternative.edit } : null;

    return {
        key: action ? actionKey(action, scopeKey(alternative)) : `scope:${scopeKey(alternative)}`,
        label: alternative.label,
        active: alternative.active === true,
        available: alternative.available !== false,
        reason: alternative.reason ?? null,
        years: yearsText(alternative.years),
        about: alternative.about ?? null,
        caveats: alternative.caveats ?? [],
        action,
    };
};

/** The `scope` alternatives grouped by axis, axes in the order the answer
 *  first names them, each with its active option first as the answer lists
 *  it. */
export const scopeOptions = (part: Part): ScopeAxis[] => {
    const axes = new Map<string, ScopeOption[]>();

    for (const alternative of ofRelation(part, 'scope')) {
        const options = axes.get(alternative.axis) ?? [];

        options.push(scopeOption(alternative));
        axes.set(alternative.axis, options);
    }

    return [...axes].map(([axis, options]) => ({ axis, options }));
};

/** "Also available": the `alternate` readings, each its dataset, then every
 *  scope option the answer offers an edit for that has data. */
export const alsoAvailable = (part: Part): ViewEntry[] => [
    ...ofRelation(part, 'alternate').map((alternative) =>
        datasetEntry(alternative, null, alternative.sentence ?? alternative.reason ?? null),
    ),
    ...scopeOptions(part).flatMap(({ options }) =>
        options.flatMap((option) =>
            option.action && option.available
                ? [
                      {
                          key: option.key,
                          label: option.label,
                          meta: option.years,
                          detail: option.about,
                          action: option.action,
                      },
                  ]
                : [],
        ),
    ),
];

// ---------------------------------------------------------------------------
// Role pickers (route 7)
// ---------------------------------------------------------------------------

/** The roles route 7 lists a part's entity options for, each a member of an
 *  edit's `set.roles`. */
export const ENTITY_ROLES = ['provider', 'recipient', 'place'] as const;

export type EntityRole = (typeof ENTITY_ROLES)[number];

/** The `role` route 7 lists a picker's options for: an entity role, or the
 *  property id of one of the dataset's constraint slots, such as
 *  `crsPurpose`, whose options carry rows and a parent. */
export type PickerRole = string;

/** Whether `role` is an entity role, which route 7 lists without parents. */
export const isEntityRole = (role: PickerRole): role is EntityRole =>
    ENTITY_ROLES.some((entity) => entity === role);

/**
 * The route 7 role a sentence token's picker lists, when it has one: the
 * entity role of a provider, recipient or place token, or the property id of
 * the constraint slot a slot token is `about` (`how:crsPurpose` is
 * `crsPurpose`). A slot token with no property names no picker.
 */
export const pickerRole = (token: Token): PickerRole | null => {
    const entity = ENTITY_ROLES.find((role) => role === token.kind);

    if (entity) return entity;
    if (token.kind !== 'slot') return null;

    return /^[^:]*:(.+)$/.exec(token.about ?? '')?.[1] ?? null;
};

export type PickerOption = {
    key: string;
    label: string;
    /** the years and rows the option covers */
    meta: string | null;
    /** the part reads this option now */
    current: boolean;
    /** the option's parent in its hierarchy; only a constraint slot's options
     *  have one */
    parent: NodeId | null;
    /** the edit a pick posts, as route 7 gives it; null for the current option
     *  and for an option with no edit */
    action: ViewAction | null;
};

const coverageText = (coverage: OptionItem['coverage']): string | null => {
    const { from, to } = coverage ?? {};

    if (from == null && to == null) return null;
    if (from == null || to == null || from === to) return `${from ?? to}`;

    return `${from}–${to}`;
};

/** The nodes `role` binds on the part: the roles of the edit the part came
 *  from, else the token's node. A token for a set with no group has no node,
 *  so an edited part's own roles are what name that set. */
export const pickerCurrent = (part: Part, role: PickerRole, token: Token): NodeId[] =>
    part.edit?.set?.roles?.[role] ?? (token.node ? [token.node] : []);

/** Route 7's items for `role` as picker rows, the options the part reads now
 *  (`current`) first. */
export const pickerOptions = (
    role: PickerRole,
    items: readonly OptionItem[],
    current: readonly NodeId[],
): PickerOption[] =>
    items
        .map((item): PickerOption => {
            const isCurrent = current.includes(item.id);
            const action: ViewAction | null =
                isCurrent || !item.edit ? null : { kind: 'edit', edit: item.edit };

            return {
                key: `${role}:${item.id}`,
                label: item.label,
                meta:
                    [coverageText(item.coverage), rowsText(item.rows, item.rows_exact)]
                        .filter(Boolean)
                        .join(' · ') || null,
                current: isCurrent,
                parent: item.parent ?? null,
                action,
            };
        })
        .toSorted((a, b) => Number(b.current) - Number(a.current));

// ---------------------------------------------------------------------------
// No-data callout
// ---------------------------------------------------------------------------

/** What the callout leads with: `choose` re-asks the question with a
 *  name settled ("Choose a Match"), `alternate` offers a different
 *  variable with data, `readings` the nearest readings with data, `change`
 *  the edits that change the reading, and `studio` hands the question on
 *  when nothing is offered. */
export type CalloutKind = 'choose' | 'alternate' | 'readings' | 'change' | 'studio';

export type Callout = {
    kind: CalloutKind;
    code: string;
    detail: string | null;
    /** how many readings DFO elected, when the refusal states it */
    electedCount: number | null;
    /** the re-asks and edits that change the reading */
    changes: ViewEntry[];
    /** the readings with data: the alternate, then the nearest */
    readings: ViewEntry[];
    /** the refusal's `next` requests that name a dataset, as its action */
    next: ViewEntry[];
};

const DATASET_PATH = /^\/v2\/datasets\/([^/]+)$/;

/** The dataset a `next` href names: the id in `/v2/datasets/{id}`, the href
 *  read as a URL, relative to the site or absolute, with any query. */
const nextDataset = (href: string): SpecId | null => {
    let url: URL;

    try {
        url = new URL(href, 'https://site.invalid');
    } catch {
        return null;
    }

    const id = DATASET_PATH.exec(url.pathname)?.[1];

    return id ? decodeURIComponent(id) : null;
};

/** A dataset entry as an action: the dataset itself on a part, or on a
 *  declined answer, which has no part, route 4's `{ base: id }`. */
const partlessEntry = (entry: ViewEntry): ViewEntry => {
    if (entry.action.kind !== 'dataset') return entry;

    const action: ViewAction = { kind: 'ask', request: { base: entry.action.dataset } };

    return { ...entry, key: actionKey(action), action };
};

/** A `next` request as an action: a GET of `/v2/datasets/{id}` is that
 *  dataset. Any other request has no action here, since the hook runs only
 *  its three. */
const nextEntry = (request: NextRequest): ViewEntry | null => {
    const dataset = request.method === 'GET' ? nextDataset(request.href) : null;

    if (!dataset) return null;

    const action: ViewAction = { kind: 'dataset', dataset };

    return { key: actionKey(action), label: dataset, meta: null, detail: null, action };
};

/** `entries` without any whose key an earlier entry, or one in `seen`,
 *  has. */
const firstOfEachKey = (entries: ViewEntry[], seen = new Set<string>()): ViewEntry[] =>
    entries.filter((entry) => {
        if (seen.has(entry.key)) return false;

        seen.add(entry.key);

        return true;
    });

/** The callout for one refusal: a part's, or, with `partless`, a declined
 *  answer's, which offers only asks. `alternatives` are the options and
 *  readings to offer: a no_data part's own, which hold its readings, and its
 *  refusal's, which hold its edits. A declined answer has only its
 *  refusal's. The code is the refusal's, open to every code the route can
 *  send: the gate that refines no_observations, or the reason. */
export const refusalCallout = (
    refusal: Refusal,
    { partless = false, alternatives = refusal.alternatives ?? [] } = {},
): Callout => {
    const edits = alternatives.filter(
        (alternative): alternative is AlternativeEdit => alternative.relation === 'edit',
    );
    const asOffered = (entries: ViewEntry[]) => (partless ? entries.map(partlessEntry) : entries);
    const changes = firstOfEachKey(
        edits.flatMap((alternative) => changeEntry(alternative, partless) ?? []),
    );
    const alternate = alternatives.flatMap((alternative) =>
        alternative.relation === 'alternate'
            ? [datasetEntry(alternative, null, alternative.sentence ?? null)]
            : [],
    );
    const nearest = alternatives.flatMap((alternative) =>
        alternative.relation === 'nearest'
            ? [datasetEntry(alternative, null, alternative.sentence ?? null)]
            : [],
    );
    const seen = new Set<string>();
    const readings = firstOfEachKey(asOffered([...alternate, ...nearest]), seen);
    const next = firstOfEachKey(
        asOffered((refusal.next ?? []).flatMap((request) => nextEntry(request) ?? [])),
        seen,
    );
    const elected = refusal.params?.elected_count;

    return {
        kind: edits.some((alternative) => alternative.ask)
            ? 'choose'
            : alternate.length > 0
              ? 'alternate'
              : nearest.length > 0
                ? 'readings'
                : changes.length > 0
                  ? 'change'
                  : 'studio',
        code: refusal.code,
        detail: refusal.detail ?? null,
        electedCount: typeof elected === 'number' ? elected : null,
        changes,
        readings,
        next,
    };
};

/** A no_data or unsupported part's callout; null for any other part. */
export const noDataCallout = (part: Part): Callout | null =>
    'refusal' in part
        ? refusalCallout(part.refusal, { alternatives: partAlternatives(part) })
        : null;

/** A declined answer's callout; null when the answer is not declined. */
export const answerCallout = (answer: Pick<Answer, 'refusal'>): Callout | null =>
    answer.refusal ? refusalCallout(answer.refusal, { partless: true }) : null;

// ---------------------------------------------------------------------------
// Why rows
// ---------------------------------------------------------------------------

export type WhyRowKind = 'assumption' | 'departure' | 'held_back' | 'warning';

/** One line of the Why panel. `about` is the binding the line is about
 *  (`where:`, `origin:`); `action` clears it, when the answer names how. */
export type WhyLine = {
    kind: WhyRowKind;
    key: string;
    code: string;
    about: string | null;
    text: string;
    action: ViewAction | null;
};

const isLabelled = (value: unknown): value is { id: string; label: string } =>
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { label?: unknown }).label === 'string';

/** The labels of a value that lists nodes, or of a warning's
 *  `params.members`. */
const labelsOf = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter(isLabelled).map((node) => node.label) : [];

const valueText = (value: unknown): string | null => {
    const labels = labelsOf(value);

    if (labels.length > 0) return labels.join(', ');

    return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
};

/** What a warning with no detail says, by code (the contract's
 *  x-warning-codes). loose_match is the Closest match notice (looseMatch). */
const WARNING_TEXT: Record<string, string> = {
    not_refreshed: 'The source has not been refreshed recently; the figures may be out of date',
    binding_folded: 'This part asks for the same data as an earlier part and is answered with it',
    not_kept: 'This version is not kept and will expire',
    members_left_out: 'Some members of the group are left out',
    group_total_differs: "The members' sum differs from the group's published total",
    unit_per_series: 'Each series is in its own unit',
    sums_components: 'The series adds its components together',
    splices_components: 'The series joins its components end to end',
};

/** A code the page has no text for, as words: `some_code` reads "Some code". */
const codeWords = (code: string): string => {
    const words = code.replaceAll('_', ' ');

    return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A warning's line: its detail, or its code's text, then the members it
 *  names. */
export const warningText = (warning: Warning): string => {
    const members = labelsOf(warning.params?.members);
    const text = warning.detail ?? WARNING_TEXT[warning.code] ?? codeWords(warning.code);

    return members.length > 0 ? `${text} (${members.join(', ')})` : text;
};

const editLine = (
    kind: 'assumption' | 'departure',
    code: string,
    about: string | undefined,
    text: string,
    edit: Edit | undefined,
): WhyLine => {
    const action: ViewAction | null = edit ? { kind: 'edit', edit } : null;

    return {
        kind,
        key: `${kind}:${code}:${about ?? ''}`,
        code,
        about: about ?? null,
        text,
        action,
    };
};

/** `lines` with every repeated key made unique: the second takes `#2`. */
const uniqueKeys = (lines: WhyLine[]): WhyLine[] => {
    const counts = new Map<string, number>();

    return lines.map((line) => {
        const count = (counts.get(line.key) ?? 0) + 1;

        counts.set(line.key, count);

        return count === 1 ? line : { ...line, key: `${line.key}#${count}` };
    });
};

const whyLines = (part: Part): WhyLine[] => [
    ...(part.assumptions ?? []).map((assumption) =>
        editLine(
            'assumption',
            assumption.code,
            assumption.about,
            assumption.detail ?? valueText(assumption.value) ?? assumption.code,
            assumption.edit,
        ),
    ),
    ...(part.departures ?? []).map((departure) =>
        editLine(
            'departure',
            departure.code,
            departure.about,
            departure.detail ?? departure.code,
            departure.edit,
        ),
    ),
    ...(part.coverage?.held_back ?? []).map((run): WhyLine => ({
        kind: 'held_back',
        key: `held_back:${run}`,
        code: 'held_back',
        about: null,
        text: run,
        action: null,
    })),
    ...(part.warnings ?? []).flatMap((warning): WhyLine[] =>
        warning.code === 'loose_match'
            ? []
            : [
                  {
                      kind: 'warning',
                      key: `warning:${warning.code}`,
                      code: warning.code,
                      about: null,
                      text: warningText(warning),
                      action: null,
                  },
              ],
    ),
];

/** The Why panel's lines for one part, in reading order: what the answer
 *  assumed, where it departs from the question, the runs it held back, then
 *  its warnings, but for loose_match, which the Closest match notice
 *  states (looseMatch). */
export const whyRows = (part: Part): WhyLine[] => uniqueKeys(whyLines(part));

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

export type CandidateCard = {
    key: string;
    /** the reading's sentence, or its dataset id when it has none */
    label: string;
    reason: string | null;
    action: ViewAction;
};

export type CandidateCards = {
    cards: CandidateCard[];
    /** how many readings the part has, of which `cards` lists the first */
    total: number;
};

const candidateCard = (candidate: Candidate): CandidateCard => {
    const action: ViewAction = { kind: 'dataset', dataset: candidate.dataset.id };

    return {
        key: actionKey(action),
        label: candidate.sentence ?? candidate.dataset.id,
        reason: candidate.reason ?? null,
        action,
    };
};

/** A candidates part's readings, each picked as its dataset; null for any
 *  other part. */
export const candidateCards = (part: Part): CandidateCards | null =>
    part.status === 'candidates'
        ? {
              cards: part.candidates.map(candidateCard),
              total: part.candidates_total ?? part.candidates.length,
          }
        : null;

// ---------------------------------------------------------------------------
// Loose match and preview
// ---------------------------------------------------------------------------

export type LooseMatch = {
    /** the measure the part reads in place of the one asked for */
    label: string | null;
};

/** The "Closest match" notice: present when the part carries a
 *  `loose_match` warning, with the measure it names. */
export const looseMatch = (part: Part): LooseMatch | null => {
    const warning = (part.warnings ?? []).find((entry) => entry.code === 'loose_match');

    if (!warning) return null;

    const label = warning.params?.label;

    return { label: typeof label === 'string' ? label : null };
};

export type PreviewView = {
    label: string | null;
    period: string | null;
    /** the value as the engine sent it, US separators, at most two
     *  decimals; an em dash for no value */
    value: string;
    unit: string | null;
};

/** A definite part's first value, shown before any data is read; null when
 *  the part has none. */
export const previewView = (preview: PartPreview | undefined): PreviewView | null =>
    preview
        ? {
              label: preview.label ?? null,
              period: preview.period ?? null,
              value: preview.value == null ? '—' : valueFormat.format(preview.value),
              unit: preview.unit ?? null,
          }
        : null;

export type PreviewColumn = { key: string; label: string };

export type PreviewTable = {
    columns: PreviewColumn[];
    /** one cell text per column, for the first `limit` rows */
    rows: string[][];
    /** the rows read, of which `rows` shows the first */
    read: number;
    /** the version holds more rows than the page read */
    more: boolean;
};

const ungroupedFormat = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
    useGrouping: false,
});

/** A cell's text: a string as sent, a number in US format with at most two
 *  decimals, a node's label; null for a value with no text. Only the value
 *  column groups its thousands, so a numeric year reads 2022. */
const cellText = (value: unknown, key: string): string | null => {
    if (typeof value === 'string') return value;
    if (typeof value === 'number') {
        return (key === 'value' ? valueFormat : ungroupedFormat).format(value);
    }
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (isLabelled(value)) return value.label;

    return null;
};

const columnLabel = (key: string): string => {
    const words = key.replaceAll('_', ' ');

    return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

const FIRST_COLUMNS = ['period', 'date'];

/** The first `limit` rows of a version's first page as a table: every
 *  column some row has text for, in the rows' own order, with the period
 *  first and the value last. */
export const previewTable = (page: RowPage, limit = 10): PreviewTable => {
    const keys = [...new Set(page.items.flatMap((row) => Object.keys(row)))].filter((key) =>
        page.items.some((row) => cellText(row[key], key) !== null),
    );
    const rank = (key: string) => (FIRST_COLUMNS.includes(key) ? 0 : key === 'value' ? 2 : 1);
    const columns = keys
        .toSorted((a, b) => rank(a) - rank(b))
        .map((key) => ({ key, label: columnLabel(key) }));

    return {
        columns,
        rows: page.items
            .slice(0, limit)
            .map((row) => columns.map(({ key }) => cellText(row[key], key) ?? '—')),
        read: page.items.length,
        more: page.next_page_token !== undefined,
    };
};
