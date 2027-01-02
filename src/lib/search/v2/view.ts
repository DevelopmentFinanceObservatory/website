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
    Name,
    NameOrigin,
    NextRequest,
    NodeId,
    NodeName,
    OptionCoverage,
    OptionCurrency,
    OptionEdit,
    OptionItem,
    OptionOther,
    Part,
    PartDefinite,
    PartPreview,
    Refusal,
    SettledBy,
    SpecId,
    Token,
    TokenSegment,
    VersionSummary,
    Warning,
} from './types.ts';
import type { DescriptionUnit } from '../../studio/description.ts';
import { unitWords } from '../../studio/descriptionBlocks.ts';
import { figureText, shownUnit, unitWords as unitName } from '../../studio/statFace.ts';
import { labelsOf, savedEditPart, warningText } from './warnings.ts';
import type { EditKind } from '../searchEvents.ts';
import { isWithdrawn, WITHDRAWAL_CHECK_FAILED, WITHDRAWN_CODE } from '../withdrawn.ts';
import { type YearSpan, yearsIn, yearSpansText } from '../../yearSpans.ts';

/** What a pick does: one of useSearchRunV2's three actions. */
export type ViewAction =
    | { kind: 'dataset'; dataset: SpecId }
    | { kind: 'edit'; edit: Edit }
    | { kind: 'ask'; request: AnswerRequest };

/** One row a surface offers. `meta` and `detail` are OptionRow's lines.
 *  `relation` is the relation of the alternative the row offers, null for a
 *  row no alternative gives (a refusal's `next`). */
export type ViewEntry = {
    key: string;
    relation: Alternative['relation'] | null;
    label: string;
    meta: string | null;
    detail: string | null;
    action: ViewAction;
};

// ---------------------------------------------------------------------------
// Keys
// ---------------------------------------------------------------------------

/** The text an ask asks: the question, the base dataset, or each part's
 *  text with the nodes its entities name, sorted. */
export const askKey = (request: AnswerRequest): string => {
    if (request.question !== undefined) return request.question;
    if (request.base !== undefined) return request.base;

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

/** What an edit changes, by the first definition member it sets or clears:
 *  the shape is a `measure`, roles and open roles an `entity`, the window a
 *  `window`, facets and party totals a `facet`, the unit a `slot`. */
const editKindOfEdit = (edit: Edit): EditKind => {
    const members = new Set([
        ...Object.keys(edit.set ?? {}),
        ...(edit.clear ?? []).map((path) => path.split('.')[0] ?? path),
    ]);

    if (members.has('shape')) return 'measure';
    if (members.has('roles') || members.has('open_roles')) return 'entity';
    if (members.has('window')) return 'window';
    if (members.has('facets') || members.has('party_totals')) return 'facet';

    return 'slot';
};

/** The kind a search event records for an action, read from the action
 *  alone: a dataset is `dataset`, an edit what it changes (editKindOfEdit),
 *  and an ask `pick`, since every ask the page offers re-asks with a name
 *  or a reading settled. */
export const editKindOf = (action: ViewAction): EditKind => {
    switch (action.kind) {
        case 'dataset':
            return 'dataset';
        case 'edit':
            return editKindOfEdit(action.edit);
        case 'ask':
            return 'pick';
    }
};

// ---------------------------------------------------------------------------
// Shared readers
// ---------------------------------------------------------------------------

const countFormat = new Intl.NumberFormat('en-US');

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

    return {
        key: actionKey(action),
        relation: alternative.relation,
        label: alternative.label,
        meta,
        detail,
        action,
    };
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
        relation: 'edit',
        label: alternative.label,
        meta: null,
        detail: null,
        action,
    };
};

// ---------------------------------------------------------------------------
// Sentence
// ---------------------------------------------------------------------------

/** A run of a part's sentence tokens in one segment, which the page draws
 *  as one block. */
export type SentenceBlock = { segment: TokenSegment; tokens: Token[] };

const isSpacing = (token: Token) => token.kind === 'text' && token.text.trim() === '';

/** The part's sentence as blocks, in token order: each run of consecutive
 *  tokens in one segment is one block. A block's leading and trailing
 *  whitespace-only text tokens are the space between blocks and are
 *  dropped, and a block left empty is dropped. A part with no tokens has no
 *  blocks. */
export const sentenceBlocks = (part: Part): SentenceBlock[] => {
    const blocks: SentenceBlock[] = [];

    for (const token of part.tokens ?? []) {
        const last = blocks.at(-1);

        if (last?.segment === token.segment) last.tokens.push(token);
        else blocks.push({ segment: token.segment, tokens: [token] });
    }

    return blocks
        .map(({ segment, tokens }) => {
            const start = tokens.findIndex((token) => !isSpacing(token));
            const end = tokens.findLastIndex((token) => !isSpacing(token));

            return { segment, tokens: start === -1 ? [] : tokens.slice(start, end + 1) };
        })
        .filter((block) => block.tokens.length > 0);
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

/** Why a unit option shows fewer years than the dataset: "No exchange rate for
 *  2024, so this shows 2020 to 2023". The years a pick shows are named only
 *  where there is an edit to pick. */
const rateGapText = (
    missing: readonly YearSpan[] | undefined,
    shows: readonly YearSpan[] | null,
): string | null => {
    if (!missing?.length) return null;

    const gap = `No exchange rate for ${yearSpansText(missing)}`;

    return shows?.length ? `${gap}, so this shows ${yearSpansText(shows)}` : gap;
};

const spansOf = (years: readonly (readonly [number, number])[] | undefined): YearSpan[] =>
    (years ?? []).map(([from, to]) => ({ from, to }));

export type ScopeOption = {
    key: string;
    label: string;
    /** the graph node the option binds, when it names one */
    node: NodeId | null;
    /** the part reads this option now (OptionRow `checked`) */
    active: boolean;
    /** the option holds data for this part; an unavailable one is muted */
    available: boolean;
    /** the availability code, when the option is unavailable */
    reason: string | null;
    years: string | null;
    about: string | null;
    /** on a unit option, the years with no exchange rate (rateGapText) */
    rateGap: string | null;
    caveats: string[];
    /** what a pick does: the option's edit, else the dataset that reads
     *  from it (a source that changes the family); null for the active
     *  option and for one the answer offers neither for */
    action: ViewAction | null;
};

export type ScopeAxis = { axis: string; options: ScopeOption[] };

const scopeKey = (alternative: AlternativeScope) =>
    `${alternative.axis}:${alternative.node ?? alternative.label}`;

const scopeAction = (alternative: AlternativeScope): ViewAction | null => {
    if (alternative.active) return null;
    if (alternative.edit) return { kind: 'edit', edit: alternative.edit };
    if (alternative.dataset) return { kind: 'dataset', dataset: alternative.dataset.id };

    return null;
};

const scopeOption = (alternative: AlternativeScope): ScopeOption => {
    const action = scopeAction(alternative);

    return {
        key: action ? actionKey(action, scopeKey(alternative)) : `scope:${scopeKey(alternative)}`,
        label: alternative.label,
        node: alternative.node ?? null,
        active: alternative.active === true,
        available: alternative.available !== false,
        reason: alternative.reason ?? null,
        years: yearsText(alternative.years),
        about: alternative.about ?? null,
        rateGap: rateGapText(
            spansOf(alternative.years_without_rate),
            alternative.edit ? spansOf(alternative.years) : null,
        ),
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

/** `axis` without the options that edit the part's dataset: each keeps the
 *  dataset's unit, so none helps where that unit is what route 7 refused. */
export const datasetScope = ({ axis, options }: ScopeAxis): ScopeAxis => ({
    axis,
    options: options.filter(({ action }) => action?.kind !== 'edit'),
});

/** Each scope axis in words, as a menu's title and a fact's label. */
const AXIS_TITLES: Record<string, string> = {
    unit: 'Unit',
    source: 'Source',
    measure_basis: 'Kind of payment',
    flow_scope: 'Flows counted',
    sector: 'Sector',
    region: 'Region',
    donor: 'Donors',
    recipient: 'Recipients',
};

export const axisTitle = (axis: string): string =>
    AXIS_TITLES[axis] ?? sentenceCase(axisWords(axis));

/** The axes each kind of sentence token changes. */
const TOKEN_AXES: Record<string, readonly string[]> = {
    unit: ['unit'],
    source: ['source'],
    measure: ['measure_basis', 'flow_scope'],
};

/** The scope axes `token` opens, each with a choice to make: an axis whose
 *  options all lack an action has none, but for the unit, whose picker reads
 *  more currencies than the answer lists. */
export const tokenAxes = (token: Token, axes: readonly ScopeAxis[]): ScopeAxis[] =>
    (TOKEN_AXES[token.kind] ?? []).flatMap(
        (name) =>
            axes.find(
                ({ axis, options }) =>
                    axis === name && (name === 'unit' || options.some(({ action }) => action)),
            ) ?? [],
    );

/** The axes the sentence's own menus hold in full. A definite part's unit
 *  token is left out: its picker lists currencies alone. */
export const placedAxes = (part: Part, axes: readonly ScopeAxis[]): Set<string> =>
    new Set(
        (part.tokens ?? [])
            .flatMap((token) => tokenAxes(token, axes).slice(0, part.status === 'definite' ? 2 : 1))
            .map(({ axis }) => axis)
            .filter((axis) => axis !== 'unit' || part.status !== 'definite'),
    );

/** "Also available": the related measures, then the `alternate` readings,
 *  each its dataset, then every scope option the answer offers an edit for
 *  that has data, but for the axes in `placed`, which the sentence's own
 *  menus hold. */
export const alsoAvailable = (part: Part, placed: ReadonlySet<string> = new Set()): ViewEntry[] => [
    ...measureMenu(part).related,
    ...ofRelation(part, 'alternate').map((alternative) =>
        datasetEntry(alternative, null, alternative.sentence ?? alternative.reason ?? null),
    ),
    ...scopeOptions(part).flatMap(({ axis, options }) =>
        options.flatMap((option) =>
            option.action && option.available && !placed.has(axis)
                ? [
                      {
                          key: option.key,
                          relation: 'scope' as const,
                          label: option.label,
                          meta: option.years,
                          detail: option.rateGap ?? option.about,
                          action: option.action,
                      },
                  ]
                : [],
        ),
    ),
];

// ---------------------------------------------------------------------------
// Years
// ---------------------------------------------------------------------------

export type YearsChoice = {
    /** the years the part reads, as the inputs open */
    from: string;
    to: string;
    /** the years its series hold data in, when the answer states them */
    data: { from: number; to: number } | null;
    /** the part reads every year with data */
    all: boolean;
};

/** What a period token's menu opens with: the years the token's words name,
 *  else the years served. Words that name one side alone ("since 2015") leave
 *  the other open, as the part's window is. */
export const yearsChoice = ({ coverage }: Pick<Part, 'coverage'>, token: Token): YearsChoice => {
    const text = token.text.trim();
    const named = (text.match(/\b\d{4}\b/g) ?? []).map(Number);
    const open = named.length === 1 && !/^(in )?\d{4}$/i.test(text);
    const since = /^(since|from)\b/i.test(text);
    const served = named.length === 0;
    const from = served ? (coverage?.from ?? null) : open && !since ? null : Math.min(...named);
    const to = served ? (coverage?.to ?? null) : open && since ? null : Math.max(...named);
    const years = coverage?.years_with_data;

    return {
        from: from === null ? '' : String(from),
        to: to === null ? '' : String(to),
        data: years ? { from: years.from, to: years.to } : null,
        all: years !== undefined && from === years.from && to === years.to,
    };
};

/** The held-back years the part serves, which an edit of its window has to ask
 *  for again, since the edit replaces the window whole. */
const servedRuns = ({ coverage }: Pick<PartDefinite, 'coverage'>): { include?: string[] } => {
    const kinds = new Set(
        (coverage?.held_back_runs ?? [])
            .filter(({ served }) => served)
            .map(({ partial }) => (partial ? 'partial' : 'projected')),
    );

    return kinds.size > 0 ? { include: [...kinds] } : {};
};

const yearOf = (text: string): number | null | undefined => {
    if (text.trim() === '') return null;

    return /^\d{4}$/.test(text.trim()) ? Number(text) : undefined;
};

/** The edit that reads `from` to `to`, an empty side left open and two years
 *  in the wrong order swapped. Null when both are empty or one is no year. */
export const yearsAction = (
    part: Pick<PartDefinite, 'coverage' | 'dataset'>,
    from: string,
    to: string,
): ViewAction | null => {
    const first = yearOf(from);
    const last = yearOf(to);

    if (first === undefined || last === undefined || (first === null && last === null)) return null;

    const swapped = first !== null && last !== null && first > last;
    const [start, end] = swapped ? [last, first] : [first, last];

    return {
        kind: 'edit',
        edit: {
            base: part.dataset.id,
            set: {
                window: {
                    kind: 'range',
                    ...servedRuns(part),
                    ...(start !== null && { from: start }),
                    ...(end !== null && { to: end }),
                },
            },
        },
    };
};

export const allYearsAction = (part: Pick<PartDefinite, 'coverage' | 'dataset'>): ViewAction => ({
    kind: 'edit',
    edit: { base: part.dataset.id, set: { window: { kind: 'all', ...servedRuns(part) } } },
});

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

    return slotProperty(token.about);
};

/** The property id a slot's `about` names: `how:crsPurpose` is `crsPurpose`. */
const slotProperty = (about: string | undefined): string | null =>
    /^[^:]*:(.+)$/.exec(about ?? '')?.[1] ?? null;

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
    /** the line under the label naming the parent, where its label is known */
    detail: string | null;
    /** the edit a pick posts, as route 7 gives it; null for the current option
     *  and for an option with no edit */
    action: ViewAction | null;
};

const coverageText = (coverage: OptionCoverage | undefined): string | null => {
    const { from, to } = coverage ?? {};

    if (from == null && to == null) return null;
    if (from == null || to == null || from === to) return `${from ?? to}`;

    return `${from}–${to}`;
};

/** The nodes `role` binds on the part: the nodes of its names of that
 *  kind (for a constraint slot, its slot names about that property), each
 *  member of a set its own name, else the token's node. A token for a set
 *  with no group has no node, so the part's names are what name that set. */
export const pickerCurrent = (part: Part, role: PickerRole, token: Token): NodeId[] => {
    const binds = (name: Name): boolean =>
        isEntityRole(role)
            ? name.kind === role
            : name.kind === 'slot' && 'about' in name && slotProperty(name.about) === role;
    const named = (part.names ?? []).flatMap((name) =>
        binds(name) && 'node' in name && name.node ? [name.node] : [],
    );

    if (named.length > 0) return [...new Set(named)];

    return token.node ? [token.node] : [];
};

/** The label of each node the part names, and of the node its `token` binds
 *  (the token's words are that node's label). */
export const partLabels = (part: Part, token?: Token): Map<NodeId, string> =>
    new Map([
        ...(token?.node ? [[token.node, token.text] as const] : []),
        ...(part.names ?? []).flatMap((name) =>
            'node' in name && name.node ? [[name.node, name.label] as const] : [],
        ),
    ]);

/** The option's edit whose `key` member is `value`. */
const optionEdit = <K extends 'change' | 'prices'>(
    edits: readonly OptionEdit[],
    key: K,
    value: OptionEdit[K],
): Edit | undefined => edits.find((offered) => offered[key] === value)?.edit;

/** The edit a row posts, as route 7 gives it. An entity row toggles its
 *  entity: route 7 offers `add` on an entity the role does not bind and
 *  `remove` on one it binds, and, where it offers neither (a role at its
 *  member cap), `set`. Any other row picks its option with `set`, null on the
 *  option the part reads now. */
const optionAction = (item: OptionItem | OptionOther, isCurrent: boolean): ViewAction | null => {
    if (!isKnownOption(item) || item.kind === 'currency') return null;

    const edit =
        optionEdit(item.edits, 'change', 'add') ??
        optionEdit(item.edits, 'change', 'remove') ??
        (isCurrent ? undefined : optionEdit(item.edits, 'change', 'set'));

    return edit ? { kind: 'edit', edit } : null;
};

const KNOWN_OPTION_KINDS = new Set<string>(['entity', 'facet', 'slot', 'currency', 'base_year']);

/** Whether route 7's `item` is of a kind the contract lists; any other is
 *  shown by its id and label alone. */
export const isKnownOption = (item: OptionItem | OptionOther): item is OptionItem =>
    KNOWN_OPTION_KINDS.has(item.kind);

/** The years, rows and parent of an option, where its kind carries them. */
const optionFacts = (
    item: OptionItem | OptionOther,
): {
    coverage?: OptionCoverage;
    rows?: number;
    rows_exact?: boolean;
    parent?: NodeId;
} => {
    if (!isKnownOption(item)) return {};

    switch (item.kind) {
        case 'entity':
        case 'facet':
            return { coverage: item.coverage, rows: item.rows, rows_exact: item.rows_exact };
        case 'slot':
            return { rows: item.rows, rows_exact: item.rows_exact, parent: item.parent };
        default:
            return {};
    }
};

/** The action that leaves an entity role unstated: the page's `clear` edit,
 *  null where route 7 gives none. */
export const pickerClearAction = (clear: Edit | null | undefined): ViewAction | null =>
    clear ? { kind: 'edit', edit: clear } : null;

/** Route 7's items for `role` as picker rows, the options the part reads now
 *  (`current`) first. A row's parent is named by the label route 7 gives it
 *  among `items`, else by `labels` (the part's own names). */
export const pickerOptions = (
    role: PickerRole,
    items: readonly (OptionItem | OptionOther)[],
    current: readonly NodeId[],
    labels: ReadonlyMap<NodeId, string> = new Map(),
): PickerOption[] => {
    const known = new Map([...labels, ...items.map((item) => [item.id, item.label] as const)]);

    return items
        .map((item): PickerOption => {
            const isCurrent = current.includes(item.id);
            const action = optionAction(item, isCurrent);
            const { coverage, rows, rows_exact, parent } = optionFacts(item);
            const parentLabel = parent ? known.get(parent) : undefined;

            return {
                key: `${role}:${item.id}`,
                label: item.label,
                meta:
                    [coverageText(coverage), rowsText(rows, rows_exact)]
                        .filter(Boolean)
                        .join(' · ') || null,
                current: isCurrent,
                parent: parent ?? null,
                detail: parentLabel ? `Within ${parentLabel}` : null,
                action,
            };
        })
        .toSorted((a, b) => Number(b.current) - Number(a.current));
};

/** What a picker says when its filter leaves none of its rows: `reading` while
 *  the rest of its pages are read, `no_match` once every page is, and nothing
 *  while a page is unread, since the option may be on it. */
export const emptyFilterNote = (
    shown: readonly unknown[],
    { next, loadingMore }: { next: string | null; loadingMore: boolean },
): 'reading' | 'no_match' | null =>
    shown.length > 0 ? null : loadingMore ? 'reading' : next === null ? 'no_match' : null;

// ---------------------------------------------------------------------------
// Unit picker (route 7 axis=currency and axis=base_year)
// ---------------------------------------------------------------------------

/** The route 7 axis listing the currencies a dataset converts to. */
export const CURRENCY_ROLE = 'currency';

/** The route 7 axis listing one currency's base years, with `currency`. */
export const BASE_YEAR_ROLE = 'base_year';

/** The currency items of a route 7 page of `axis=currency`. */
const currencyItems = (items: readonly (OptionItem | OptionOther)[]): OptionCurrency[] =>
    items.filter((item): item is OptionCurrency => item.kind === 'currency');

/** The ids of a route 7 page of `axis=base_year` that are the base year of
 *  the unit in force. */
export const activeBaseYears = (items: readonly (OptionItem | OptionOther)[]): NodeId[] =>
    items.flatMap((item) =>
        isKnownOption(item) && item.kind === 'base_year' && item.active ? [item.id] : [],
    );

export type UnitPrices = 'current' | 'constant';

/** One currency the unit picker lists at a price basis. */
export type CurrencyRow = {
    key: string;
    /** the ISO 4217 code, route 7's item id */
    code: string;
    label: string;
    /** constant prices: the base year the edit states; then the years the
     *  conversion shows */
    meta: string | null;
    /** the years with no exchange rate at this basis (rateGapText) */
    detail: string | null;
    /** this currency at this basis is the unit in force, route 7's `active` */
    active: boolean;
    /** the edit route 7 gives for this currency at this basis; null where it
     *  gives none, as for the unit in force */
    action: ViewAction | null;
    /** constant prices: the currency takes more than one base year, which
     *  axis=base_year lists */
    otherYears: boolean;
    /** constant prices: the base years in words, where a year between them has
     *  no exchange rate ("2000 to 2023, and 2025") */
    baseYears: string | null;
};

const CURRENCY_ROLE_TITLES: Record<string, string> = {
    provider: 'Provider',
    recipient: 'Recipient',
    place: 'Place',
};

const hasRoles = (item: OptionCurrency): boolean => (item.roles?.length ?? 0) > 0;

const currencyLabel = (item: OptionCurrency): string => {
    const name = item.label.charAt(0).toUpperCase() + item.label.slice(1);
    const roles = (item.roles ?? []).map((role) => CURRENCY_ROLE_TITLES[role] ?? role);

    return roles.length > 0 ? `${roles.join(' and ')}'s currency: ${item.label}` : name;
};

/** The price basis the unit in force is stated at: constant where a currency
 *  item's `constant` is active, otherwise current. */
export const activePrices = (items: readonly (OptionItem | OptionOther)[]): UnitPrices =>
    currencyItems(items).some((item) => item.constant?.active) ? 'constant' : 'current';

/**
 * Route 7's currency items as the unit picker's rows at `prices`: each
 * currency the dataset converts at that basis, the unit in force first, then
 * the currencies of the part's bound entities (`roles`) and the rest in
 * route 7's order. A
 * pick posts the basis's edit as route 7 gives it; at constant prices that
 * edit states the base year route 7 completes to (`base_year`).
 */
export const currencyRows = (
    items: readonly (OptionItem | OptionOther)[],
    prices: UnitPrices,
): CurrencyRow[] =>
    currencyItems(items)
        .toSorted(
            (a, b) =>
                Number(b[prices]?.active ?? false) - Number(a[prices]?.active ?? false) ||
                Number(hasRoles(b)) - Number(hasRoles(a)),
        )
        .flatMap((item): CurrencyRow[] => {
            const basis = item[prices];

            if (!basis) return [];

            const edit = optionEdit(item.edits, 'prices', prices);
            const years = prices === 'constant' ? (basis.base_years ?? []) : [];
            const coverage = coverageText(basis.coverage);

            return [
                {
                    key: `${prices}:${item.id}`,
                    code: item.id,
                    label: currencyLabel(item),
                    meta:
                        [
                            prices === 'constant' && basis.base_year != null
                                ? `${basis.base_year} prices`
                                : null,
                            coverage,
                        ]
                            .filter(Boolean)
                            .join(' · ') || null,
                    detail: rateGapText(basis.years_without_rate, edit ? [basis.coverage] : null),
                    active: basis.active,
                    action: edit && !basis.active ? { kind: 'edit', edit } : null,
                    otherYears: yearsIn(years).length > 1,
                    baseYears: years.length > 1 ? yearSpansText(years) : null,
                },
            ];
        });

// ---------------------------------------------------------------------------
// No-data callout
// ---------------------------------------------------------------------------

/** What the callout leads with: `choose` re-asks the question with a
 *  name settled ("Choose a Match"), `alternate` offers a different
 *  variable with data, `readings` the nearest readings with data, `change`
 *  the edits that change the reading, `catalogue` shows what DFO holds, at
 *  a place when the refusal names one, and `studio` hands the question on
 *  when nothing is offered. */
export type CalloutKind = 'choose' | 'alternate' | 'readings' | 'change' | 'catalogue' | 'studio';

/** The catalogue a refusal's `next` reads: the whole of it (route 13,
 *  `GET /v2/graph/node?kind=source`), or the variables with data at one place (route 15,
 *  `GET /v2/graph/node/members?id=<place>&relation=variable`). */
export type CalloutCatalogue = { place: NodeId | null };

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
    /** the catalogue the refusal's `next` reads, when it names one */
    catalogue: CalloutCatalogue | null;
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

const NODES_PATH = '/v2/graph/node';
const MEMBERS_PATH = '/v2/graph/node/members';

/** The catalogue a `next` request reads: a GET of the source nodes
 *  with no other parameter is the whole catalogue, and a GET of route 15 for a
 *  node's variables is the catalogue at that place. Null for any other request. */
const nextCatalogue = (request: NextRequest): CalloutCatalogue | null => {
    if (request.method !== 'GET') return null;

    let url: URL;

    try {
        url = new URL(request.href, 'https://site.invalid');
    } catch {
        return null;
    }

    if (url.pathname === NODES_PATH && url.search === '?kind=source') {
        return { place: null };
    }

    const place = url.searchParams.get('id');

    return url.pathname === MEMBERS_PATH && url.searchParams.get('relation') === 'variable' && place
        ? { place }
        : null;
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

    return {
        key: actionKey(action),
        relation: null,
        label: dataset,
        meta: null,
        detail: null,
        action,
    };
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
    const catalogue =
        (refusal.next ?? []).map(nextCatalogue).find((found) => found !== null) ?? null;

    return {
        kind: edits.some((alternative) => alternative.ask)
            ? 'choose'
            : alternate.length > 0
              ? 'alternate'
              : nearest.length > 0
                ? 'readings'
                : changes.length > 0
                  ? 'change'
                  : catalogue
                    ? 'catalogue'
                    : 'studio',
        code: refusal.code,
        detail: refusal.detail ?? null,
        electedCount: typeof elected === 'number' ? elected : null,
        changes,
        readings,
        next,
        catalogue,
    };
};

/**
 * A callout's choices in the order it shows them: `lead`, the group its kind
 * names (the re-asks and edits for `choose` and `change`, the readings and
 * the dataset `next` requests for `alternate` and `readings`, the `next`
 * requests for `catalogue` and `studio`), and `more`, every other group's,
 * so a refusal that offers several kinds of choice shows each one.
 */
export const calloutChoices = (callout: Callout): { lead: ViewEntry[]; more: ViewEntry[] } => {
    switch (callout.kind) {
        case 'choose':
        case 'change':
            return { lead: callout.changes, more: [...callout.readings, ...callout.next] };
        case 'alternate':
        case 'readings':
            return { lead: [...callout.readings, ...callout.next], more: callout.changes };
        case 'catalogue':
        case 'studio':
            return { lead: callout.next, more: [...callout.changes, ...callout.readings] };
    }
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

export type WhyRowKind =
    | 'name'
    | 'scope'
    | 'open_axis'
    | 'assumption'
    | 'departure'
    | 'held_back'
    | 'warning'
    | 'code'
    | 'licence';

/** One line of the Why panel. `code` is the name origin of a `name` line,
 *  the publisher code of a `code` line, and the assumption, departure or
 *  warning code of any other. `about` is the binding the line is about
 *  (`where:`, `origin:`); `nodes` the graph nodes it names; `action` clears
 *  it, when the answer names how. */
export type WhyLine = {
    kind: WhyRowKind;
    key: string;
    code: string;
    about: string | null;
    text: string;
    nodes: NodeId[];
    /** a `code` line's: the part's data is that series alone */
    exact?: boolean;
    action: ViewAction | null;
};

/** The origins of a part's names in the order the panel lists them, each
 *  with its line's lead. */
const NAME_ORIGINS: [NameOrigin, string][] = [
    ['asked', 'Asked for'],
    ['served', 'Read from'],
    ['provider_reported', "Reported by the provider's own table"],
    ['assumed', 'Assumed'],
    ['excluded', 'Left out'],
];

/** One line per origin the part's names hold: the labels of that origin's
 *  names, each once, and their nodes. */
const nameLines = (names: readonly Name[]): WhyLine[] =>
    NAME_ORIGINS.flatMap(([origin, lead]): WhyLine[] => {
        const named = names.filter(
            (name): name is NodeName =>
                name.kind !== 'code' && 'origin' in name && name.origin === origin,
        );

        if (named.length === 0) return [];

        // A name the graph has no label for is worded by its id, which says nothing.
        const labels = [
            ...new Set(
                named.flatMap(({ label }) => (/^(provenance|dc)\//.test(label) ? [] : [label])),
            ),
        ];
        const nodes = [...new Set(named.flatMap((name) => (name.node ? [name.node] : [])))];

        return [
            {
                kind: 'name',
                key: `name:${origin}`,
                code: origin,
                about: null,
                text: labels.length > 0 ? `${lead}: ${labels.join(', ')}` : lead,
                nodes,
                action: null,
            },
        ];
    });

/** The lead of a scope line, by what settled the axis's active option.
 *  `asked` and `assumed` read as the name roles of the same value. */
const SETTLED_LEADS: Record<SettledBy, string> = {
    asked: 'Asked for',
    carried: 'Carried from earlier',
    assumed: 'Assumed',
    held: 'Kept from the dataset',
};

/** One line per rule axis the part states what settled: the active
 *  option's label, led by how it was settled. A name line already states an
 *  option that one of the part's names has the label of. */
const scopeLines = (part: Part): WhyLine[] =>
    ofRelation(part, 'scope').flatMap((alternative): WhyLine[] =>
        alternative.active &&
        alternative.settled_by &&
        !part.names?.some((name) => 'label' in name && name.label === alternative.label)
            ? [
                  {
                      kind: 'scope',
                      key: `scope:${alternative.axis}`,
                      code: alternative.settled_by,
                      about: alternative.axis,
                      text: `${SETTLED_LEADS[alternative.settled_by]}: ${alternative.label}`,
                      nodes: [],
                      action: null,
                  },
              ]
            : [],
    );

/** One line per publisher code the part's names hold, saying whether the
 *  part's data is that series alone. */
const codeLines = (names: readonly Name[]): WhyLine[] =>
    names.flatMap((name): WhyLine[] =>
        name.kind === 'code' && 'exact' in name
            ? [
                  {
                      kind: 'code',
                      key: `code:${name.text}`,
                      code: name.text,
                      about: null,
                      text: name.exact
                          ? `Publisher code ${name.text}: this series exactly`
                          : `Publisher code ${name.text}: not this series alone`,
                      nodes: [],
                      exact: name.exact,
                      action: null,
                  },
              ]
            : [],
    );

const valueText = (value: unknown): string | null => {
    const labels = labelsOf(value);

    if (labels.length > 0) return labels.join(', ');

    return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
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
        nodes: [],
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

/** An axis property in words: camel case split, a leading table name dropped
 *  (crsTypeOfFinance reads "type of finance", dac2aAidType "aid type"). */
const axisWords = (axis: string): string =>
    axis
        .replace(/^(crs|dac\d[ab]?)(?=[A-Z])/, '')
        .replaceAll('_', ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase();

const sentenceCase = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;

/** One line per axis a definite part leaves open: how many values its data
 *  holds there, and how many of its series state none. An axis bound to
 *  several codes is not open. */
const openAxes = (part: Part): { axis: string; summable: boolean; text: string }[] =>
    part.status === 'definite'
        ? (part.open_axes ?? [])
              .filter(({ bound }) => !bound)
              .map(({ axis, distinct, summable, unstated }) => ({
                  axis,
                  summable,
                  text: `${axisWords(axis)}, ${distinct} ${distinct === 1 ? 'value' : 'values'}${
                      unstated > 0 ? `, ${unstated} unstated` : ''
                  }`,
              }))
        : [];

const openAxisLines = (part: Part): WhyLine[] =>
    openAxes(part).map(({ axis, text }) => ({
        kind: 'open_axis',
        key: `open_axis:${axis}`,
        code: axis,
        about: axis,
        text: `Left open: ${text}`,
        nodes: [],
        action: null,
    }));

/** A definite part's licence, when the answer names one. */
const licenceLines = (part: Part): WhyLine[] =>
    part.status === 'definite' && part.licence
        ? [
              {
                  kind: 'licence',
                  key: 'licence',
                  code: 'licence',
                  about: null,
                  text: `Licence: ${part.licence.label}`,
                  nodes: [],
                  action: null,
              },
          ]
        : [];

/** Whether the card of one of the part's readings says it was withdrawn. */
const marksWithdrawal = (part: Part): boolean =>
    part.status === 'candidates' && part.candidates.some(isWithdrawn);

/** The part's warnings, with a failed withdrawal check that stands on one of
 *  its readings, whose card does not say it. */
const partWarnings = (part: Part): Warning[] => [
    ...(part.warnings ?? []),
    ...(part.status === 'candidates' ? part.candidates : [])
        .flatMap(({ warnings }) => warnings ?? [])
        .filter(({ code }) => code === WITHDRAWAL_CHECK_FAILED),
];

const whyLines = (part: Part): WhyLine[] => [
    ...nameLines(part.names ?? []),
    ...scopeLines(part),
    ...openAxisLines(part),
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
        nodes: [],
        action: null,
    })),
    ...partWarnings(part).flatMap((warning, index, warnings): WhyLine[] =>
        warning.code === 'loose_match' ||
        savedEditPart(warning) !== null ||
        (warning.code === WITHDRAWN_CODE && marksWithdrawal(part)) ||
        (warning.code === WITHDRAWAL_CHECK_FAILED &&
            warnings.findIndex(({ code }) => code === warning.code) < index)
            ? []
            : [
                  {
                      kind: 'warning',
                      key: `warning:${warning.code}`,
                      code: warning.code,
                      about: null,
                      text: warningText(warning),
                      nodes: [],
                      action: null,
                  },
              ],
    ),
    ...codeLines(part.names ?? []),
    ...licenceLines(part),
];

/** The Why panel's lines for one part, in reading order: what the part
 *  names, by role (asked, served, provider_reported, assumed, excluded),
 *  what settled each rule axis's active scope option, the axes it leaves
 *  open, what the answer assumed, where it departs from the question, the runs it
 *  held back, its warnings, but for loose_match, which the Closest match
 *  notice states (looseMatch), and a candidates part's withdrawal, which the
 *  reading's card states (candidateCard), the publisher codes of its data, then its
 *  licence. */
export const whyRows = (part: Part): WhyLine[] => uniqueKeys(whyLines(part));

// ---------------------------------------------------------------------------
// About this answer
// ---------------------------------------------------------------------------

export type AboutFact = { key: string; label: string; value: string; note: string | null };

export type AboutSource = {
    name: string;
    /** the source's graph node, when the version names it */
    node: NodeId | null;
    publisher: string | null;
    licence: { label: string; url: string | null } | null;
};

/** The "About this answer" panel of a definite part. */
export type AboutAnswer = {
    facts: AboutFact[];
    /** what the answer assumed, each with the edit that clears it */
    assumed: WhyLine[];
    /** the warnings not in the open (openLines), the runs of years held back, and a source that is the
     *  provider's own report */
    notes: string[];
    /** the axes the total can be split by */
    inside: string[];
    /** the other axes left open, whose values do not add up */
    open: string[];
    sources: AboutSource[];
    cite: string;
};

const TOKEN_TITLES: Record<string, string> = {
    measure: 'Measure',
    provider: 'Provider',
    recipient: 'Recipient',
    place: 'Place',
    period: 'Years',
    unit: 'Unit',
    method: 'Method',
};

const PICKED = 'Picked by the search.';

const SETTLED_NOTES: Record<SettledBy, string | null> = {
    asked: null,
    assumed: PICKED,
    carried: 'Carried from earlier.',
    held: 'Kept from the dataset.',
};

/** What each token of the sentence states, then the rule axes the sentence
 *  does not word, the names left out, and the publisher codes. */
const aboutFacts = (part: Part): AboutFact[] => {
    const tokens = (part.tokens ?? []).flatMap((token): Omit<AboutFact, 'key'>[] => {
        const property = token.kind === 'slot' ? slotProperty(token.about) : null;
        const label = property ? sentenceCase(axisWords(property)) : TOKEN_TITLES[token.kind];

        return label
            ? [
                  {
                      label,
                      value: sentenceCase(token.text.trim()),
                      note: token.origin === 'assumed' ? PICKED : null,
                  },
              ]
            : [];
    });
    // A purpose slot words the sector, and the panel lists the sources apart.
    const worded = new Set([
        'unit',
        'source',
        ...(part.tokens?.some(({ about }) => /purpose/i.test(slotProperty(about) ?? ''))
            ? ['sector']
            : []),
    ]);
    const rules = ofRelation(part, 'scope').flatMap((option): Omit<AboutFact, 'key'>[] =>
        option.active && option.settled_by && !worded.has(option.axis)
            ? [
                  {
                      label: axisTitle(option.axis),
                      value: sentenceCase(option.label),
                      note: SETTLED_NOTES[option.settled_by] ?? null,
                  },
              ]
            : [],
    );
    const excluded = (part.names ?? []).flatMap((name) =>
        'origin' in name && name.origin === 'excluded' ? [name.label] : [],
    );
    const codes = (part.names ?? []).flatMap((name): Omit<AboutFact, 'key'>[] =>
        name.kind === 'code' && 'exact' in name
            ? [
                  {
                      label: 'Publisher code',
                      value: name.text,
                      note: name.exact ? 'This series exactly.' : 'Not this series alone.',
                  },
              ]
            : [],
    );
    const facts = [
        ...tokens,
        ...rules,
        ...(excluded.length > 0
            ? [{ label: 'Left out', value: [...new Set(excluded)].join(', '), note: null }]
            : []),
        ...codes,
    ];

    return facts.map((fact, index) => ({ key: `${index}:${fact.label}`, ...fact }));
};

/** The sources a version cites, or, until one is read, those the
 *  sentence names, else the one in force, with the part's licence where it names one source. */
const aboutSources = (part: Part, version: VersionSummary | null): AboutSource[] => {
    const cited = (version?.citation ?? []).flatMap((entry): AboutSource[] =>
        entry.source
            ? [
                  {
                      name: entry.source,
                      node: entry.ref ?? null,
                      publisher: entry.publisher ?? null,
                      licence: entry.licence
                          ? { label: entry.licence, url: entry.licence_url ?? null }
                          : null,
                  },
              ]
            : [],
    );

    if (cited.length > 0) return cited;

    const tokens = (part.tokens ?? []).flatMap(({ kind, text }) =>
        kind === 'source' ? [text] : [],
    );
    const named =
        tokens.length > 0
            ? tokens
            : ofRelation(part, 'scope').flatMap(({ active, axis, label }) =>
                  active && axis === 'source' ? [label] : [],
              );
    const licence = part.status === 'definite' && named.length === 1 ? part.licence : undefined;

    return named.map((name) => ({
        name,
        node: null,
        publisher: null,
        licence: licence ? { label: licence.label, url: licence.url ?? null } : null,
    }));
};

/** The panel's contents: from the answer alone, and, once a `version` is
 *  read, with its sources and its citation, which states the data's year. */
export const aboutAnswer = (part: Part, version: VersionSummary | null): AboutAnswer => {
    const lines = whyRows(part);
    const shown = new Set(openLines(part).map(({ key }) => key));
    const axes = openAxes(part);
    const sources = aboutSources(part, version);
    const named = [...new Set(sources.map(({ name }) => name))].join(', ');

    return {
        facts: aboutFacts(part),
        assumed: lines.filter(({ kind }) => kind === 'assumption'),
        notes: [
            ...new Set(
                lines
                    .filter(
                        ({ kind, code, key }) =>
                            !shown.has(key) &&
                            (kind === 'warning' ||
                                kind === 'held_back' ||
                                code === 'provider_reported'),
                    )
                    .map(({ text }) => sentenceCase(text)),
            ),
        ],
        inside: axes.filter(({ summable }) => summable).map(({ text }) => sentenceCase(text)),
        open: axes.filter(({ summable }) => !summable).map(({ text }) => sentenceCase(text)),
        sources,
        cite:
            version?.cite_text ??
            `${named ? `${named}, via the ` : ''}Development Finance Observatory`,
    };
};

/** Lines that stand in the open under a definite part's sentence: where the
 *  answer departs from the question, and each warning that bears on the
 *  figures. A `_defaulted` warning repeats what the sentence words as
 *  assumed, so the panel alone holds it. */
export const openLines = (part: Part): WhyLine[] => {
    const serious = new Set(
        partWarnings(part).flatMap(({ code, severity }) =>
            severity === 'info' || code.endsWith('_defaulted') ? [] : [code],
        ),
    );

    return whyRows(part).filter(
        ({ kind, code }) => kind === 'departure' || (kind === 'warning' && serious.has(code)),
    );
};

/** How many rows the part's data holds: the version's own count once it is
 *  read, else the answer's, `upTo` where that is a bound. */
export const rowCount = (
    part: Part,
    version: VersionSummary | null,
): { rows: number; upTo: boolean } | null => {
    if (version?.coverage?.rows !== undefined) return { rows: version.coverage.rows, upTo: false };

    return part.coverage?.rows === undefined
        ? null
        : { rows: part.coverage.rows, upTo: part.coverage.rows_exact !== true };
};

/** The panel's Details: the years, series, unit, latest value and licence. */
export const detailFacts = (
    part: Part,
    version: VersionSummary | null,
): { label: string; value: string }[] => {
    const coverage = version?.coverage ?? part.coverage;
    const years = coverageText(
        coverage?.from != null && coverage.to != null
            ? { from: coverage.from, to: coverage.to }
            : undefined,
    );
    const latest = part.status === 'definite' ? previewView(part.preview) : null;
    const unit = part.tokens?.find(({ kind }) => kind === 'unit')?.text;
    const rows: [string, string | null | undefined][] = [
        ['Years', years],
        ['Series', coverage?.series === undefined ? null : countFormat.format(coverage.series)],
        ['Unit', unit && sentenceCase(unit)],
        ['Latest', latest && `${latest.value} (${latest.period})`],
        ['Licence', part.status === 'definite' ? part.licence?.label : null],
    ];

    return rows.flatMap(([label, value]) => (value ? [{ label, value }] : []));
};

// ---------------------------------------------------------------------------
// Candidates
// ---------------------------------------------------------------------------

/** Why a reading is offered, by the contract's code. A code without words
 *  here leaves the card its sentence alone. */
const CANDIDATE_REASONS: Record<string, string> = {
    name_ambiguous: 'One meaning of a name in your question',
    structural: 'The same measure in another form',
    nominated: 'Another reading of your words',
    twin: 'An equal series that has data',
    direction: 'The same flow in the other direction',
    breakdown: 'The same measure, split or converted another way',
};

export type CandidateCard = {
    key: string;
    /** the reading's sentence, or its dataset id when it has none */
    label: string;
    reason: string | null;
    /** whether the reading's data was withdrawn */
    withdrawn: boolean;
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
        reason: (candidate.reason && CANDIDATE_REASONS[candidate.reason]) ?? null,
        withdrawn: isWithdrawn(candidate),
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
    /** the value in its unit, at most two decimals; an em dash for no value */
    value: string;
    /** in words, for the value beside it; null for a percentage, whose value
     *  has the sign */
    unit: string | null;
};

/** A definite part's first value, shown before any data is read; null when
 *  the part has none. */
export const previewView = (preview: PartPreview | undefined): PreviewView | null =>
    preview
        ? {
              label: preview.label ?? null,
              period: preview.period ?? null,
              value:
                  preview.value == null ? '—' : figureText(preview.value, preview.unit, 'grouped'),
              unit: unitName(preview.unit, preview.value ?? undefined),
          }
        : null;

export type PreviewColumn = { key: string; label: string };

/** The rows a preview table shows: route 11's first page (RowPage), or a
 *  version's facts `preview`, whose rows hold each role's label. */
export type PreviewPage = {
    items: readonly Record<string, unknown>[];
    next_page_token?: string;
    /** The unit of a share's `part_value` and `whole_value` (VersionFacts). */
    amounts_unit?: DescriptionUnit | null;
    /** How many rows and series the whole result holds (Coverage), and how many
     *  members on each dimension, by its column's id (`stat_var`, a role), where
     *  they are known. */
    total?: {
        rows?: number;
        series?: number;
        dimensions?: readonly { name: string; count?: number }[];
    };
};

/** What a definite part says of its whole result, for its preview: its number
 *  of series, and its one variable when it serves one. The rows of its
 *  coverage are left out, since a page that ends says so itself. */
export const partTotal = ({
    coverage,
    members,
}: Pick<Part, 'coverage' | 'members'>): PreviewPage['total'] => ({
    series: coverage?.series,
    ...(members?.served === 1 ? { dimensions: [{ name: 'stat_var', count: 1 }] } : {}),
});

export type PreviewTable = {
    columns: PreviewColumn[];
    /** one cell text per column, for each row the page read */
    rows: string[][];
    /** the version holds more rows than the page read */
    more: boolean;
};

const ungroupedFormat = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
    useGrouping: false,
});

/** A cell's text: a string as sent, a number that is no figure, such as a
 *  year, ungrouped; null for a value with no text. */
const cellText = (value: unknown): string | null => {
    if (typeof value === 'string') return value;

    return typeof value === 'number' ? ungroupedFormat.format(value) : null;
};

/** A column key as a heading: financingRecipient reads "Recipient", crsPurpose
 *  "Purpose", and observationAbout "Place", the site's word for it, as does the
 *  start of a column beside it. */
export const columnLabel = (key: string): string =>
    key === 'stat_var'
        ? 'Variable'
        : sentenceCase(
              axisWords(
                  key
                      .replace(/^observationAbout(?=_|$)/, 'place')
                      .replace(/^financing(?=Provider|Recipient)/, ''),
              ),
          );

/** The period column: route 11's rows (FrameRow) name it `time_period`, a
 *  version's facts preview (PreviewRow) `period`. */
const PERIODS = ['time_period', 'period'];

const LABEL_SUFFIX = '_label';

/** The text of a row's cell in column `key`. A label column (a role's, or
 *  `stat_var_label`) with no name in it reads the id beside it. */
const columnText = (row: Record<string, unknown>, key: string): string | null =>
    cellText(row[key]) ??
    (key.endsWith(LABEL_SUFFIX) ? cellText(row[key.slice(0, -LABEL_SUFFIX.length)]) : null);

/** What a cell names, by which rows are told apart: a label column's id,
 *  since two ids can share one label. */
const columnIdentity = (row: Record<string, unknown>, key: string): string | null =>
    (key.endsWith(LABEL_SUFFIX) ? cellText(row[key.slice(0, -LABEL_SUFFIX.length)]) : null) ??
    cellText(row[key]);

/** Reads the text of each of `rows` in column `key`, with the id beside a
 *  name that two ids share. */
export const columnReader = (
    rows: readonly Record<string, unknown>[],
    key: string,
): ((row: Record<string, unknown>) => string | null) => {
    const ids = new Map<string | null, Set<string | null>>();

    for (const row of rows) {
        const text = columnText(row, key);

        ids.set(text, (ids.get(text) ?? new Set()).add(columnIdentity(row, key)));
    }

    return (row) => {
        const text = columnText(row, key);

        return (ids.get(text)?.size ?? 0) > 1 ? `${text} (${columnIdentity(row, key)})` : text;
    };
};

/** The columns a label column stands in for: the id it names (`stat_var` or
 *  FrameRow's `<role>`), and a role's code and party columns. */
const labelledAway = (label: string): string[] => {
    const role = label.slice(0, -LABEL_SUFFIX.length);

    return [
        role,
        `${role}_code`,
        `${role}_code_system`,
        `${role}_party_kind`,
        `${role}_type`,
        `${role}_party_class`,
        `${role}_party_whole`,
    ];
};

/** The two amounts that a row of a share was divided from, by the heading each
 *  shows under, before its unit. */
const AMOUNTS: ReadonlyMap<string, string> = new Map([
    ['part_value', 'Part'],
    ['whole_value', 'Whole'],
]);

/** What a file's columns beside another column are named after it with, where a
 *  row reads the same without them (`droppable_columns` in dfo-apis). */
const OPTIONAL_SUFFIXES = [LABEL_SUFFIX, '_code', '_code_system', '_party_class'] as const;

/** The columns of a file with `columns` that a CSV can leave out, in the file's
 *  order: those named after another column of it, and a share's two amounts. A
 *  column with a label of its own is one the rows are by, and stays. */
export const optionalColumns = (columns: readonly string[]): string[] => {
    const names = new Set(columns);

    return columns.filter(
        (name) =>
            !names.has(`${name}${LABEL_SUFFIX}`) &&
            (AMOUNTS.has(name) ||
                OPTIONAL_SUFFIXES.some(
                    (suffix) => name.endsWith(suffix) && names.has(name.slice(0, -suffix.length)),
                )),
    );
};

/** The columns of a row (FrameRow) that say something of its value. Every
 *  other one but the period is a dimension, which tells series apart. */
export const VALUE_FACTS: ReadonlySet<string> = new Set([
    ...AMOUNTS.keys(),
    'unit',
    'currency',
    'price_basis',
    'base_year',
    'measurementMethod',
    'provenance',
    'status',
]);

/** `rows` with the newest period first and, within one, the largest value. */
export const newestFirst = (
    rows: readonly Record<string, unknown>[],
): Record<string, unknown>[] => {
    const period = (row: Record<string, unknown>) =>
        cellText(PERIODS.map((key) => row[key]).find((value) => value != null)) ?? '';
    const value = (row: Record<string, unknown>) =>
        typeof row.value === 'number' ? row.value : Number.NEGATIVE_INFINITY;

    return rows.toSorted((a, b) => {
        const [later, earlier] = [period(b), period(a)];

        if (later !== earlier) return later > earlier ? 1 : -1;

        return value(b) === value(a) ? 0 : value(b) > value(a) ? 1 : -1;
    });
};

/** A version's first page as a table, the rows route 11 read
 *  (PREVIEW_ROWS, rowsHref) or its facts preview, in the rows' own order,
 *  with the period first and the value last, then a share's two amounts, under
 *  headings that state their unit, and empty where null. A column shows when some row has text for it
 *  and, on a page of two or more rows, its text differs between rows: a fact
 *  every row shares is the part's sentence, unit or source, which the page
 *  states above the table. A page short of the result's rows cannot say what
 *  the rest share, so there every dimension shows (all but VALUE_FACTS), unless the
 *  result is one series or holds one member on it. A role shows by its `<role>_label`, under the
 *  role's heading, in place of its id, code and party columns, and a
 *  variable by its `stat_var_label` in place of its id. A row whose label is
 *  null shows the id. The period, value and amount columns always show. */
export const previewTable = (page: PreviewPage): PreviewTable => {
    const more = page.next_page_token !== undefined || (page.total?.rows ?? 0) > page.items.length;
    const unsettled = more && page.total?.series !== 1;
    const single = new Set(
        page.total?.dimensions?.flatMap(({ name, count }) => (count === 1 ? [name] : [])),
    );
    const present = [...new Set(page.items.flatMap((row) => Object.keys(row)))].filter((key) =>
        page.items.some((row) => cellText(row[key]) !== null),
    );
    const replaced = new Set(
        present
            .filter((key) => key.endsWith(LABEL_SUFFIX) && key.length > LABEL_SUFFIX.length)
            .flatMap(labelledAway),
    );
    const always = (key: string) => PERIODS.includes(key) || key === 'value' || AMOUNTS.has(key);
    const name = (key: string) =>
        key.endsWith(LABEL_SUFFIX) ? key.slice(0, -LABEL_SUFFIX.length) : key;
    const varies = (key: string) =>
        page.items.length < 2 ||
        (unsettled && !VALUE_FACTS.has(name(key)) && !single.has(name(key))) ||
        new Set(page.items.map((row) => columnIdentity(row, key))).size > 1;
    const units = new Set(page.items.map((row) => cellText(row.unit_label)));
    const [unit] = units;
    // A percentage has its sign beside each value.
    const valueUnit = units.size === 1 && unit && !/percent|%/i.test(unit) ? unit : null;
    const amountHeading = (key: string) => {
        if (key === 'value' && valueUnit) return `Value (${valueUnit})`;
        if (PERIODS.includes(key) && page.items.every((row) => /^\d{4}$/.test(`${row[key]}`))) {
            return 'Year';
        }

        const heading = AMOUNTS.get(key);

        return heading && page.amounts_unit
            ? `${heading} (${unitWords(page.amounts_unit)})`
            : heading;
    };
    const drawn = present.filter((key) => !replaced.has(key) && (always(key) || varies(key)));
    // A variable's label joins the values of its axes, so it repeats the axis
    // columns wherever those tell every variable apart.
    const axes = drawn.filter((key) => /^(crs|dac\d)/.test(key));
    const variables = new Map<string, string | null>();
    const told =
        axes.length > 0 &&
        page.items.every((row) => {
            const values = JSON.stringify(axes.map((key) => cellText(row[key])));
            const variable = columnIdentity(row, 'stat_var');
            const known = variables.get(values) ?? variable;

            variables.set(values, known);

            return known === variable;
        });
    const keys = told ? drawn.filter((key) => name(key) !== 'stat_var') : drawn;
    const rank = (key: string) =>
        PERIODS.includes(key) ? 0 : AMOUNTS.has(key) ? 3 : key === 'value' ? 2 : 1;
    const columns = keys
        .toSorted((a, b) => rank(a) - rank(b))
        .map((key) => ({ key, label: amountHeading(key) ?? columnLabel(name(key)) }));

    const { amounts_unit: amounts } = page;
    const amountsUnit = amounts && 'label' in amounts ? amounts.label : null;

    const readers = columns.map(({ key }) => {
        if (AMOUNTS.has(key)) {
            return (row: Record<string, unknown>) => {
                const amount = row[key];

                return typeof amount === 'number' ? figureText(amount, amountsUnit, 'grouped') : '';
            };
        }

        const read = columnReader(page.items, key);

        if (key === 'value') {
            return (row: Record<string, unknown>) =>
                typeof row.value === 'number'
                    ? figureText(
                          row.value,
                          typeof row.unit === 'string' ? row.unit : null,
                          'grouped',
                      )
                    : read(row);
        }

        return key === 'unit'
            ? (row: Record<string, unknown>) =>
                  shownUnit(read(row), typeof row.value === 'number' ? row.value : undefined)
            : read;
    });

    return {
        columns,
        rows: page.items.map((row) => readers.map((read) => read(row) ?? '—')),
        more,
    };
};
