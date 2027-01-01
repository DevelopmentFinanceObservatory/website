/**
 * The model for one centred term the DFO document does not declare, built from its node view and
 * the full model.
 *
 * Nodes merge only here. The centre comes from the view. Every other ref takes the DFO document's
 * node when the document has it, so a view's neighbour never replaces one. Ask the full model
 * whether a ref is in the document, since the centre's model has the view's neighbours too.
 */
import { ORIGIN_SWITCHES, type OriginSwitch } from './explore.ts';
import { openEntries, type Centre, type FocusBox } from './focus.ts';
import {
    settled,
    type Loadable,
    type NodeViewState,
    type Refusal,
    type Servable,
    type Waiting,
} from './load.ts';
import { ROLES, withNodes, type Model } from './model.ts';
import type { CappedListing, SchemaNode, SchemaNodeView } from './wire.ts';

/** A members listing that stopped at its cap makes the centre's list incomplete. */
export function centreNodes(full: Model, view: SchemaNodeView): readonly SchemaNode[] {
    const centre = view.centre.ref;
    const nodes = full.nodes.filter((node) => node.ref !== centre);
    const { instances } = view.centre;
    const membersCut = view.capped.some((cap) =>
        cutsOf(cap, centre).some((listing) => listing.kind === 'members'),
    );
    nodes.push(
        membersCut && instances !== null
            ? { ...view.centre, instances: { ...instances, complete: false } }
            : view.centre,
    );
    for (const node of view.nodes) {
        if (node.ref !== centre && full.node(node.ref) === undefined) nodes.push(node);
    }
    return nodes;
}

const centreModels = new WeakMap<Model, WeakMap<SchemaNodeView, Model>>();

/** Shares the full model's usage index, and builds once per pair, so the caches per model stay. */
export function centreModel(full: Model, view: SchemaNodeView): Model {
    let byView = centreModels.get(full);
    if (byView === undefined) {
        byView = new WeakMap();
        centreModels.set(full, byView);
    }
    const cached = byView.get(view);
    if (cached !== undefined) return cached;
    const model = withNodes(full, {
        generation: full.generation,
        nodes: [...centreNodes(full, view)],
    });
    byView.set(view, model);
    return model;
}

/**
 * How completely a centre's model has the centre's links:
 * - `complete`: the DFO document declares the centre, or its node view left nothing out.
 * - `partial`: the node view stopped the `capped` listings at their cap.
 * - `unresolved`: the node view has not landed, so the links shown are the DFO document's and the
 *   usage documents' alone. `loading` is false once the view failed or was refused.
 */
export type Completeness =
    | { readonly state: 'complete' }
    | { readonly state: 'partial'; readonly capped: readonly CappedListing[] }
    | { readonly state: 'unresolved'; readonly loading: boolean };

export const COMPLETE: Completeness = Object.freeze({ state: 'complete' });
export const LINKS_LOADING: Completeness = Object.freeze({ state: 'unresolved', loading: true });
export const LINKS_MISSING: Completeness = Object.freeze({ state: 'unresolved', loading: false });

/** The capped listing a node view sends when its walk down the centre's class tree stopped. */
export const DESCENDANTS = 'subClassOf+';

export const viewCompleteness = (view: SchemaNodeView): Completeness =>
    view.capped.length === 0 ? COMPLETE : Object.freeze({ state: 'partial', capped: view.capped });

/**
 * Why a list may have less than the graph:
 * - `capped`: a listing it is read from stopped at its cap.
 * - `descendants`: the view's walk down the class tree stopped, so counts over kinds of the centre
 *   stop there.
 * - `unresolved`: the centre's node view has not landed.
 */
export type ListGap = 'capped' | 'descendants' | 'unresolved';

/**
 * A listing drawn from a centre's model that a capped listing can cut:
 * - `arc`: the picture's box for the arc `property` into the centre (`in`) or out of it (`out`).
 * - `declared`: the properties declared for the centre class.
 * - `descendants`: the walk down the centre's class tree.
 * - `members`: the members of the centre value list.
 * - `setWith`: the properties whose range is `list`, which a value in that list shows as "Set
 *   with".
 * - `open`: the panel's line for the open property `property`.
 */
export type DrawnListing =
    | { readonly kind: 'arc'; readonly property: string; readonly direction: 'in' | 'out' }
    | { readonly kind: 'declared' }
    | { readonly kind: 'descendants' }
    | { readonly kind: 'members' }
    | { readonly kind: 'setWith'; readonly list: string }
    | { readonly kind: 'open'; readonly property: string };

const DECLARED: DrawnListing = Object.freeze({ kind: 'declared' });
const WALK: DrawnListing = Object.freeze({ kind: 'descendants' });
const MEMBERS: DrawnListing = Object.freeze({ kind: 'members' });

/** A property the table lacks is one of the centre's arcs or open properties. */
const CENTRE_CUTS: ReadonlyMap<string, readonly DrawnListing[]> = new Map([
    [DESCENDANTS, [WALK]],
    // The walk below starts from the direct children, so cutting them cuts it too.
    ['subClassOf', [{ kind: 'arc', property: 'subClassOf', direction: 'in' }, WALK]],
    ['domainIncludes', [DECLARED]],
    ['typeOf', [MEMBERS]],
    // A cap on a Property centre's range classes (past the first few) cuts "Takes its value from".
    ['rangeIncludes/subClassOf+', [{ kind: 'arc', property: 'rangeIncludes', direction: 'out' }]],
    // A cap on a value centre's type classes (past the first few) cuts "Value list".
    ['typeOf/rangeIncludes', [{ kind: 'arc', property: 'typeOf', direction: 'out' }]],
]);

const NEIGHBOUR_CUTS: ReadonlyMap<string, (ref: string) => readonly DrawnListing[]> = new Map([
    ['rangeIncludes', (ref: string) => [{ kind: 'setWith', list: ref } as const]],
]);

export const cutsOf = (cap: CappedListing, centre: string): readonly DrawnListing[] => {
    if (cap.ref !== centre) return NEIGHBOUR_CUTS.get(cap.property)?.(cap.ref) ?? [];
    return (
        CENTRE_CUTS.get(cap.property) ?? [
            { kind: 'arc', property: cap.property, direction: 'in' },
            { kind: 'open', property: cap.property },
        ]
    );
};

const isCut = (
    completeness: Completeness,
    centre: string,
    match: (listing: DrawnListing) => boolean,
): boolean =>
    completeness.state === 'partial' &&
    completeness.capped.some((cap) => cutsOf(cap, centre).some(match));

/** A class's role box has the gaps of its scoped list. */
export function boxGaps(box: FocusBox, id: string, completeness: Completeness): readonly ListGap[] {
    if (completeness.state === 'complete') return [];
    if (completeness.state === 'unresolved') return ['unresolved'];
    const { via } = box;
    if (via.kind === 'arc') {
        const cut = isCut(
            completeness,
            id,
            (listing) =>
                listing.kind === 'arc' &&
                listing.direction === via.direction &&
                via.properties.some((arc) => arc === listing.property),
        );
        return cut ? ['capped'] : [];
    }
    if (via.kind === 'valueList') {
        const cut = isCut(
            completeness,
            id,
            (listing) => listing.kind === 'setWith' && listing.list === via.list,
        );
        return cut ? ['capped'] : [];
    }
    const role = (ROLES as readonly string[]).includes(box.key);
    return role ? classListGaps(id, completeness) : [];
}

/** `capped` when declared properties are cut, `descendants` when those of narrower classes are. */
export function classListGaps(id: string, completeness: Completeness): readonly ListGap[] {
    if (completeness.state === 'complete') return [];
    if (completeness.state === 'unresolved') return ['unresolved'];
    const gaps: ListGap[] = [];
    if (isCut(completeness, id, (listing) => listing.kind === 'declared')) gaps.push('capped');
    if (isCut(completeness, id, (listing) => listing.kind === 'descendants')) {
        gaps.push('descendants');
    }
    return gaps;
}

export const openLineCut = (completeness: Completeness, id: string, property: string): boolean =>
    isCut(completeness, id, (listing) => listing.kind === 'open' && listing.property === property);

const IN_ARC_LISTINGS: ReadonlySet<string> = new Set([
    'typeOf',
    'subClassOf',
    'subPropertyOf',
    'specializationOf',
    'rangeIncludes',
    'domainIncludes',
]);

/**
 * The Graph API leaves out a property whose values are all literals and total more than 32 KiB,
 * such as the geoJson properties of `country/USA`, and lists it as capped. A capped property the
 * centre has is cut short instead (`openLineCut`).
 */
export const leftOutProperties = (
    completeness: Completeness,
    node: SchemaNode,
): readonly string[] =>
    completeness.state !== 'partial'
        ? []
        : completeness.capped.flatMap(({ ref, property }) =>
              ref === node.ref &&
              !CENTRE_CUTS.has(property) &&
              !IN_ARC_LISTINGS.has(property) &&
              !Object.hasOwn(node.other_properties, property)
                  ? [property]
                  : [],
          );

export const leftOutLine = (names: readonly string[]): string | null => {
    if (names.length === 0) return null;
    if (names.length === 1) return `Left out because it is too large to load here: ${names[0]}.`;
    const list = `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    return `Left out because they are too large to load here: ${list}.`;
};

/** In the order boxes, members, open properties. `walk`: some kinds of `id` are left out. */
export function pictureCuts(
    model: Model,
    id: string,
    boxes: readonly FocusBox[],
    completeness: Completeness,
): { readonly lists: readonly string[]; readonly walk: boolean } {
    if (completeness.state !== 'partial') return { lists: [], walk: false };
    const gaps = boxes.map((box) => ({ box, gaps: boxGaps(box, id, completeness) }));
    const members =
        model.hasValueList(id) && isCut(completeness, id, (listing) => listing.kind === 'members');
    return {
        lists: [
            ...gaps.filter((entry) => entry.gaps.includes('capped')).map(({ box }) => box.title),
            ...(members ? ['Values'] : []),
            ...openEntries(model, id)
                .filter((entry) => openLineCut(completeness, id, entry.property))
                .map((entry) => entry.label),
        ],
        walk: gaps.some((entry) => entry.gaps.includes('descendants')),
    };
}

export type NodeViewFailure = Extract<Loadable<unknown>, { readonly status: 'failed' }>;

export type RefusalKind = Refusal['status'];

export type CentreLine =
    | { readonly kind: 'failed'; readonly failure: NodeViewFailure; readonly retrying: boolean }
    | { readonly kind: 'refused'; readonly refusal: RefusalKind };

/** `loading` is a wait for a term the DFO document lacks. */
export type CentreRoute =
    | {
          readonly kind: 'draw';
          readonly model: Model;
          readonly completeness: Completeness;
          readonly line: CentreLine | null;
      }
    | { readonly kind: 'loading'; readonly waiting: Waiting | null }
    | { readonly kind: 'refused'; readonly refusal: RefusalKind };

export const needsNodeView = (full: Model, centre: Centre): boolean =>
    centre.kind === 'node' && full.node(centre.id)?.declared_by !== 'dfo';

/**
 * A term DFO does not declare draws from its centre's model once the node view lands. Until then, or
 * after a failure or refusal, a term the DFO document has draws from the full model, unresolved. A
 * term it lacks waits for the view, and draws from the full model after a failure. After a refusal
 * it does so only when a usage document or terms list names it, and otherwise the refusal shows
 * alone.
 *
 * `state` is null before the view's load starts, and `lastFailure` stays on show while a retry
 * loads.
 */
export function routeCentre(
    full: Model,
    centre: Centre,
    state: NodeViewState | null,
    {
        lastFailure = null,
        listed = false,
    }: { lastFailure?: NodeViewFailure | null; listed?: boolean } = {},
): CentreRoute {
    const fromFull = (line: CentreLine | null = null, completeness = LINKS_MISSING) =>
        ({ kind: 'draw', model: full, completeness, line }) as const;
    if (!needsNodeView(full, centre)) return fromFull(null, COMPLETE);
    if (state?.status === 'ready') {
        return {
            kind: 'draw',
            model: centreModel(full, state.value),
            completeness: viewCompleteness(state.value),
            line: null,
        };
    }
    if (state?.status === 'failed') {
        return fromFull({ kind: 'failed', failure: state, retrying: false });
    }
    if (state?.status === 'loading' && lastFailure !== null) {
        return fromFull({ kind: 'failed', failure: lastFailure, retrying: true }, LINKS_LOADING);
    }
    if (full.node(centre.id) !== undefined) {
        if (state === null || state.status === 'loading') return fromFull(null, LINKS_LOADING);
        // The document holds the term, so "not on the graph" would contradict the picture.
        return fromFull(
            state.status === 'notHeld' ? null : { kind: 'refused', refusal: state.status },
        );
    }
    if (state === null) return { kind: 'loading', waiting: null };
    if (state.status === 'loading') return { kind: 'loading', waiting: state.waiting };
    if (listed || full.term(centre.id) !== undefined) {
        return fromFull({ kind: 'refused', refusal: state.status });
    }
    return { kind: 'refused', refusal: state.status };
}

/** Such a dataset may come with a usage document still loading, so the view waits for it. */
export function awaitedDataset(
    full: Model,
    ids: readonly (string | null)[],
    usage: Readonly<Record<OriginSwitch, Servable<unknown> | null>>,
): string | null {
    if (ORIGIN_SWITCHES.every((origin) => settled(usage[origin]))) return null;
    return ids.find((id): id is string => id !== null && full.dataset(id) === undefined) ?? null;
}
