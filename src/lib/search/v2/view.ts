/**
 * What each search surface shows for a v2 part, as a display model of labels and actions. Edits and
 * asks are taken verbatim from the answer.
 * Each entry's `key` is its action's identity (`actionKey`). A callout lists an action once, so its
 * keys are unique, and Why rows that would share a key take `#2` and `#3`.
 * A declined answer has no part, so its callout offers only asks.
 * No runtime imports, so `node --test` imports this module directly.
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
    PartPreview,
    Refusal,
    SettledBy,
    SpecId,
    Token,
    TokenSegment,
    Warning,
} from './types.ts';
import type { DescriptionUnit } from '../../studio/description.ts';
import { unitWords } from '../../studio/descriptionBlocks.ts';
import { figureText, shownUnit, unitWords as unitName } from '../../studio/statFace.ts';
import { labelsOf, savedEditPart, warningText } from './warnings.ts';
import type { EditKind } from '../searchEvents.ts';
import { isWithdrawn, WITHDRAWAL_CHECK_FAILED, WITHDRAWN_CODE } from '../withdrawn.ts';
import { type YearSpan, yearsIn, yearSpansText } from '../../yearSpans.ts';

export type ViewAction =
    | { kind: 'dataset'; dataset: SpecId }
    | { kind: 'edit'; edit: Edit }
    | { kind: 'ask'; request: AnswerRequest };

export type ViewEntry = {
    key: string;
    relation: Alternative['relation'] | null;
    label: string;
    meta: string | null;
    detail: string | null;
    action: ViewAction;
};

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

const countFormat = new Intl.NumberFormat('en-US');

export const rowsText = (rows?: number, exact?: boolean): string | null =>
    typeof rows === 'number'
        ? `${exact === false ? 'up to ' : ''}${countFormat.format(rows)} ${rows === 1 ? 'row' : 'rows'}`
        : null;

/** A no_data part has its readings and re-asks on the refusal, so both lists are read. */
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

export type SentenceBlock = { segment: TokenSegment; tokens: Token[] };

const isSpacing = (token: Token) => token.kind === 'text' && token.text.trim() === '';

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

export type MeasureMenu = {
    measures: ViewEntry[];
    related: ViewEntry[];
    relatedTitle: string | null;
    nearest: ViewEntry[];
    truncated: boolean;
};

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

export const yearsText = (years: readonly (readonly [number, number])[] | undefined) =>
    years && years.length > 0
        ? years.map(([start, end]) => (start === end ? `${start}` : `${start}–${end}`)).join(', ')
        : null;

/** The years shown are named only where there is an edit to pick. */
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
    node: NodeId | null;
    active: boolean;
    available: boolean;
    reason: string | null;
    years: string | null;
    about: string | null;
    rateGap: string | null;
    caveats: string[];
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

/** Axes are in the order the answer first names them. */
export const scopeOptions = (part: Part): ScopeAxis[] => {
    const axes = new Map<string, ScopeOption[]>();

    for (const alternative of ofRelation(part, 'scope')) {
        const options = axes.get(alternative.axis) ?? [];

        options.push(scopeOption(alternative));
        axes.set(alternative.axis, options);
    }

    return [...axes].map(([axis, options]) => ({ axis, options }));
};

/** `axis` without the options that edit the part's dataset: each keeps the dataset's unit, so none
 *  helps where route 7 refused that unit. */
export const datasetScope = ({ axis, options }: ScopeAxis): ScopeAxis => ({
    axis,
    options: options.filter(({ action }) => action?.kind !== 'edit'),
});

/** The part's unit token opens the currency picker only where the answer states unit scope
 *  alternatives. */
export const offersUnitScope = (part: Part): boolean =>
    scopeOptions(part).some(({ axis }) => axis === 'unit');

export const alsoAvailable = (part: Part): ViewEntry[] => [
    ...measureMenu(part).related,
    ...ofRelation(part, 'alternate').map((alternative) =>
        datasetEntry(alternative, null, alternative.sentence ?? alternative.reason ?? null),
    ),
    ...scopeOptions(part).flatMap(({ options }) =>
        options.flatMap((option) =>
            option.action && option.available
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

export const ENTITY_ROLES = ['provider', 'recipient', 'place'] as const;

export type EntityRole = (typeof ENTITY_ROLES)[number];

export type PickerRole = string;

export const isEntityRole = (role: PickerRole): role is EntityRole =>
    ENTITY_ROLES.some((entity) => entity === role);

export const pickerRole = (token: Token): PickerRole | null => {
    const entity = ENTITY_ROLES.find((role) => role === token.kind);

    if (entity) return entity;
    if (token.kind !== 'slot') return null;

    return slotProperty(token.about);
};

const slotProperty = (about: string | undefined): string | null =>
    /^[^:]*:(.+)$/.exec(about ?? '')?.[1] ?? null;

export type PickerOption = {
    key: string;
    label: string;
    meta: string | null;
    current: boolean;
    parent: NodeId | null;
    detail: string | null;
    /** Null for the current option and for an option with no edit. */
    action: ViewAction | null;
};

const coverageText = (coverage: OptionCoverage | undefined): string | null => {
    const { from, to } = coverage ?? {};

    if (from == null && to == null) return null;
    if (from == null || to == null || from === to) return `${from ?? to}`;

    return `${from}–${to}`;
};

/** The nodes `role` binds on the part. A token for a set with no group has no node, so the part's
 *  names are read first. */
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

export const partLabels = (part: Part, token?: Token): Map<NodeId, string> =>
    new Map([
        ...(token?.node ? [[token.node, token.text] as const] : []),
        ...(part.names ?? []).flatMap((name) =>
            'node' in name && name.node ? [[name.node, name.label] as const] : [],
        ),
    ]);

const optionEdit = <K extends 'change' | 'prices'>(
    edits: readonly OptionEdit[],
    key: K,
    value: OptionEdit[K],
): Edit | undefined => edits.find((offered) => offered[key] === value)?.edit;

/** An entity row toggles its entity. Where route 7 offers neither `add` nor `remove` (a role at its
 *  member cap), it takes `set`. Any other row picks its option with `set`, null on the option the
 *  part reads now. */
const optionAction = (item: OptionItem | OptionOther, isCurrent: boolean): ViewAction | null => {
    if (!isKnownOption(item) || item.kind === 'currency') return null;

    const edit =
        optionEdit(item.edits, 'change', 'add') ??
        optionEdit(item.edits, 'change', 'remove') ??
        (isCurrent ? undefined : optionEdit(item.edits, 'change', 'set'));

    return edit ? { kind: 'edit', edit } : null;
};

const KNOWN_OPTION_KINDS = new Set<string>(['entity', 'facet', 'slot', 'currency', 'base_year']);

export const isKnownOption = (item: OptionItem | OptionOther): item is OptionItem =>
    KNOWN_OPTION_KINDS.has(item.kind);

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

export const pickerClearAction = (clear: Edit | null | undefined): ViewAction | null =>
    clear ? { kind: 'edit', edit: clear } : null;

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

/** `reading` while the rest of the pages are read, `no_match` once every page is, and null while a
 *  page is unread, since the option may be on it. */
export const emptyFilterNote = (
    shown: readonly unknown[],
    { next, loadingMore }: { next: string | null; loadingMore: boolean },
): 'reading' | 'no_match' | null =>
    shown.length > 0 ? null : loadingMore ? 'reading' : next === null ? 'no_match' : null;

export const CURRENCY_ROLE = 'currency';

export const BASE_YEAR_ROLE = 'base_year';

const currencyItems = (items: readonly (OptionItem | OptionOther)[]): OptionCurrency[] =>
    items.filter((item): item is OptionCurrency => item.kind === 'currency');

export const activeBaseYears = (items: readonly (OptionItem | OptionOther)[]): NodeId[] =>
    items.flatMap((item) =>
        isKnownOption(item) && item.kind === 'base_year' && item.active ? [item.id] : [],
    );

export type UnitPrices = 'current' | 'constant';

export type CurrencyRow = {
    key: string;
    code: string;
    label: string;
    meta: string | null;
    detail: string | null;
    active: boolean;
    action: ViewAction | null;
    otherYears: boolean;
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

export const activePrices = (items: readonly (OptionItem | OptionOther)[]): UnitPrices =>
    currencyItems(items).some((item) => item.constant?.active) ? 'constant' : 'current';

/** The unit in force comes first, then the currencies of the part's bound entities (`roles`), then
 *  the rest in route 7's order. At constant prices a row's edit states the base year route 7
 *  completes to (`base_year`). */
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

/** `choose` re-asks the question with a name settled, `alternate` offers a different variable with
 *  data, `readings` the nearest readings with data, `change` the edits that change the reading, and
 *  `catalogue` what DFO has. `studio` hands the question on when nothing is offered. */
export type CalloutKind = 'choose' | 'alternate' | 'readings' | 'change' | 'catalogue' | 'studio';

export type CalloutCatalogue = { place: NodeId | null };

export type Callout = {
    kind: CalloutKind;
    code: string;
    detail: string | null;
    electedCount: number | null;
    changes: ViewEntry[];
    readings: ViewEntry[];
    next: ViewEntry[];
    catalogue: CalloutCatalogue | null;
};

const DATASET_PATH = /^\/v2\/datasets\/([^/]+)$/;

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

const partlessEntry = (entry: ViewEntry): ViewEntry => {
    if (entry.action.kind !== 'dataset') return entry;

    const action: ViewAction = { kind: 'ask', request: { base: entry.action.dataset } };

    return { ...entry, key: actionKey(action), action };
};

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

const firstOfEachKey = (entries: ViewEntry[], seen = new Set<string>()): ViewEntry[] =>
    entries.filter((entry) => {
        if (seen.has(entry.key)) return false;

        seen.add(entry.key);

        return true;
    });

/** `partless` is for a declined answer, whose callout offers only asks. `alternatives` are the
 *  options and readings to offer: for a part, its own and its refusal's (`partAlternatives`). */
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

/** `lead` is the group the callout's kind names, and `more` every other group, so a refusal that
 *  offers several kinds of choice shows each one. */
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

export const noDataCallout = (part: Part): Callout | null =>
    'refusal' in part
        ? refusalCallout(part.refusal, { alternatives: partAlternatives(part) })
        : null;

export const answerCallout = (answer: Pick<Answer, 'refusal'>): Callout | null =>
    answer.refusal ? refusalCallout(answer.refusal, { partless: true }) : null;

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

/** One line of the Why panel. `code` is the name origin of a `name` line, the publisher code of a
 *  `code` line, and the assumption, departure or warning code of any other. `about` is the binding
 *  the line is about (`where:`, `origin:`). */
export type WhyLine = {
    kind: WhyRowKind;
    key: string;
    code: string;
    about: string | null;
    text: string;
    nodes: NodeId[];
    exact?: boolean;
    action: ViewAction | null;
};

const NAME_ORIGINS: [NameOrigin, string][] = [
    ['asked', 'Asked for'],
    ['served', 'Read from'],
    ['provider_reported', "Reported by the provider's own table"],
    ['assumed', 'Assumed'],
    ['excluded', 'Left out'],
];

const nameLines = (names: readonly Name[]): WhyLine[] =>
    NAME_ORIGINS.flatMap(([origin, lead]): WhyLine[] => {
        const named = names.filter(
            (name): name is NodeName =>
                name.kind !== 'code' && 'origin' in name && name.origin === origin,
        );

        if (named.length === 0) return [];

        const labels = [...new Set(named.map((name) => name.label))];
        const nodes = [...new Set(named.flatMap((name) => (name.node ? [name.node] : [])))];

        return [
            {
                kind: 'name',
                key: `name:${origin}`,
                code: origin,
                about: null,
                text: `${lead}: ${labels.join(', ')}`,
                nodes,
                action: null,
            },
        ];
    });

const SETTLED_LEADS: Record<SettledBy, string> = {
    asked: 'Asked for',
    carried: 'Carried from earlier',
    assumed: 'Assumed',
    held: 'Kept from the dataset',
};

const scopeLines = (part: Part): WhyLine[] =>
    ofRelation(part, 'scope').flatMap((alternative): WhyLine[] =>
        alternative.active && alternative.settled_by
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

const uniqueKeys = (lines: WhyLine[]): WhyLine[] => {
    const counts = new Map<string, number>();

    return lines.map((line) => {
        const count = (counts.get(line.key) ?? 0) + 1;

        counts.set(line.key, count);

        return count === 1 ? line : { ...line, key: `${line.key}#${count}` };
    });
};

const axisWords = (axis: string): string =>
    (axis.startsWith('crs') ? axis.slice(3) : axis)
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase();

/** How many values the data has on each open axis, and how many series state none. An axis bound to
 *  several codes is not open. */
const openAxisLines = (part: Part): WhyLine[] =>
    part.status === 'definite'
        ? (part.open_axes ?? [])
              .filter(({ bound }) => !bound)
              .map((open) => ({
                  kind: 'open_axis',
                  key: `open_axis:${open.axis}`,
                  code: open.axis,
                  about: open.axis,
                  text: `Left open: ${axisWords(open.axis)}, ${open.distinct} ${
                      open.distinct === 1 ? 'value' : 'values'
                  }${open.unstated > 0 ? `, ${open.unstated} unstated` : ''}`,
                  nodes: [],
                  action: null,
              }))
        : [];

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

const marksWithdrawal = (part: Part): boolean =>
    part.status === 'candidates' && part.candidates.some(isWithdrawn);

/** A failed withdrawal check stands on one of the part's readings, whose card does not say it, so
 *  it is added here. */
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

/** The Closest match notice states `loose_match`, and a reading's card its withdrawal, so neither
 *  is here. */
export const whyRows = (part: Part): WhyLine[] => uniqueKeys(whyLines(part));

export type CandidateCard = {
    key: string;
    label: string;
    reason: string | null;
    withdrawn: boolean;
    action: ViewAction;
};

export type CandidateCards = {
    cards: CandidateCard[];
    total: number;
};

const candidateCard = (candidate: Candidate): CandidateCard => {
    const action: ViewAction = { kind: 'dataset', dataset: candidate.dataset.id };

    return {
        key: actionKey(action),
        label: candidate.sentence ?? candidate.dataset.id,
        reason: candidate.reason ?? null,
        withdrawn: isWithdrawn(candidate),
        action,
    };
};

export const candidateCards = (part: Part): CandidateCards | null =>
    part.status === 'candidates'
        ? {
              cards: part.candidates.map(candidateCard),
              total: part.candidates_total ?? part.candidates.length,
          }
        : null;

export type LooseMatch = {
    label: string | null;
};

export const looseMatch = (part: Part): LooseMatch | null => {
    const warning = (part.warnings ?? []).find((entry) => entry.code === 'loose_match');

    if (!warning) return null;

    const label = warning.params?.label;

    return { label: typeof label === 'string' ? label : null };
};

export type PreviewView = {
    label: string | null;
    period: string | null;
    value: string;
    unit: string | null;
};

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

/** Route 11's first page, or a version's facts `preview`, whose rows have each role's label. */
export type PreviewPage = {
    items: readonly Record<string, unknown>[];
    next_page_token?: string;
    amounts_unit?: DescriptionUnit | null;
    total?: {
        rows?: number;
        series?: number;
        dimensions?: readonly { name: string; count?: number }[];
    };
};

/** The rows of the coverage are left out, since a page that ends says so itself. */
export const partTotal = ({
    coverage,
    members,
}: Pick<Part, 'coverage' | 'members'>): PreviewPage['total'] => ({
    series: coverage?.series,
    ...(members?.served === 1 ? { dimensions: [{ name: 'stat_var', count: 1 }] } : {}),
});

export type PreviewTable = {
    columns: PreviewColumn[];
    rows: string[][];
    more: boolean;
};

const ungroupedFormat = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
    useGrouping: false,
});

const cellText = (value: unknown): string | null => {
    if (typeof value === 'string') return value;

    return typeof value === 'number' ? ungroupedFormat.format(value) : null;
};

/** `financingRecipient` reads "Financing recipient". `observationAbout` reads "Place", the site's
 *  word for it, as does the start of a column beside it. */
export const columnLabel = (key: string): string => {
    const words = key
        .replace(/^observationAbout(?=_|$)/, 'place')
        .replaceAll('_', ' ')
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .toLowerCase();

    return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/** Route 11's rows name it `time_period`, and a version's facts preview `period`. */
const PERIODS = ['time_period', 'period'];

const LABEL_SUFFIX = '_label';

/** A label column with no name in it reads the id beside it. */
const columnText = (row: Record<string, unknown>, key: string): string | null =>
    cellText(row[key]) ??
    (key.endsWith(LABEL_SUFFIX) ? cellText(row[key.slice(0, -LABEL_SUFFIX.length)]) : null);

/** A label column is told apart by its id, since two ids can share one label. */
const columnIdentity = (row: Record<string, unknown>, key: string): string | null =>
    (key.endsWith(LABEL_SUFFIX) ? cellText(row[key.slice(0, -LABEL_SUFFIX.length)]) : null) ??
    cellText(row[key]);

/** Adds the id beside a name that two ids share. */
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

const AMOUNTS: ReadonlyMap<string, string> = new Map([
    ['part_value', 'Part'],
    ['whole_value', 'Whole'],
]);

/** A column named after another with one of these suffixes can be dropped, since the rows read the
 *  same without it (`droppable_columns` in dfo-apis). */
const OPTIONAL_SUFFIXES = [LABEL_SUFFIX, '_code', '_code_system', '_party_class'] as const;

/** Includes a share's two amounts. A column with a label of its own is one the rows are by, and
 *  stays. */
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

/** Every other column but the period is a dimension, which tells series apart. */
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

/**
 * The period comes first and the value last, then a share's two amounts, whose headings state their
 * unit. These columns always show.
 * Another column shows when some row has text for it and, on a page of two or more rows, its text
 * differs between rows: a fact every row shares is stated above the table. A page short of the
 * result's rows cannot say what the rest share, so there every dimension shows, unless the result
 * is one series or has one member on it.
 * A role or variable shows by its label, in place of its id, code and party columns, and by its id
 * where the label is null.
 */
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
    const amountHeading = (key: string) => {
        const heading = AMOUNTS.get(key);

        return heading && page.amounts_unit
            ? `${heading} (${unitWords(page.amounts_unit)})`
            : heading;
    };
    const keys = present.filter((key) => !replaced.has(key) && (always(key) || varies(key)));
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
