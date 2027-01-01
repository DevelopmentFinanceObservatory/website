/**
 * The Explore screen's state in the URL query, so a view can be shared and the browser's history
 * steps between views.
 *
 * `?list=` is `dfo` or a class dcid, `?node=` a term, `?dataset=` a provenance dcid, `?show=` the
 * dataset filter (a provenance dcid or `all`), and `?base=1` and `?un=1` the Data Commons switches.
 * `node` wins over `dataset`, and `dataset` over `list`. Every link in the section keeps `show`,
 * `base` and `un`.
 */
import type { DatasetFilter, ListScope, Model } from './model.ts';
import { EXPLORE_PATH } from './paths.ts';

export type ExploreView =
    | { readonly kind: 'start' }
    | { readonly kind: 'list'; readonly scope: ListScope }
    | { readonly kind: 'node'; readonly id: string }
    | { readonly kind: 'dataset'; readonly id: string };

/**
 * A centred term or dataset, the dataset filter and the check's reading of seed headers cover every
 * origin whatever the switches say.
 */
export const ORIGIN_SWITCHES = ['base', 'un'] as const;

export type OriginSwitch = (typeof ORIGIN_SWITCHES)[number];

export type Carried = {
    readonly show: DatasetFilter;
    readonly base: boolean;
    readonly un: boolean;
};

export type ExploreState = Carried & { readonly view: ExploreView };

export const ALL = 'all';

export const DFO = 'dfo';

export const START_VIEW: ExploreView = Object.freeze({ kind: 'start' });
export const NO_FILTER: DatasetFilter = Object.freeze({ kind: 'none' });

export const NO_CARRIED: Carried = Object.freeze({ show: NO_FILTER, base: false, un: false });

export type QueryReader = { get(name: string): string | null };

export const queryValue = (params: QueryReader, name: string): string | null => {
    const raw = params.get(name);
    return raw === null || raw === '' ? null : raw;
};

const readView = (params: QueryReader): ExploreView => {
    const node = queryValue(params, 'node');
    if (node !== null) return { kind: 'node', id: node };
    const dataset = queryValue(params, 'dataset');
    if (dataset !== null) return { kind: 'dataset', id: dataset };
    const list = queryValue(params, 'list');
    if (list !== null) {
        return {
            kind: 'list',
            scope: list === DFO ? { kind: 'dfo' } : { kind: 'class', id: list },
        };
    }
    return START_VIEW;
};

const readShow = (params: QueryReader): DatasetFilter => {
    const show = queryValue(params, 'show');
    if (show === null) return NO_FILTER;
    return show === ALL ? { kind: 'all' } : { kind: 'dataset', id: show };
};

export const readCarried = (params: QueryReader): Carried => ({
    show: readShow(params),
    base: queryValue(params, 'base') === '1',
    un: queryValue(params, 'un') === '1',
});

export const writeCarried = (params: URLSearchParams, carried: Carried): void => {
    const { show } = carried;
    if (show.kind === 'all') params.set('show', ALL);
    else if (show.kind === 'dataset') params.set('show', show.id);
    for (const name of ORIGIN_SWITCHES) {
        if (carried[name]) params.set(name, '1');
    }
};

export const queryString = (params: URLSearchParams): string => {
    const query = params.toString();
    return query === '' ? '' : `?${query}`;
};

export const carriedHref = (path: string, carried: Carried): string => {
    const params = new URLSearchParams();
    writeCarried(params, carried);
    return `${path}${queryString(params)}`;
};

export const switchOrigin = (search: string, name: OriginSwitch, on: boolean): string => {
    const params = new URLSearchParams(search);
    if (on) params.set(name, '1');
    else params.delete(name);
    return queryString(params);
};

export const readExplore = (params: QueryReader): ExploreState => ({
    view: readView(params),
    ...readCarried(params),
});

export const exploreQuery = (state: ExploreState): string => {
    const params = new URLSearchParams();
    const { view } = state;
    if (view.kind === 'node') params.set('node', view.id);
    else if (view.kind === 'dataset') params.set('dataset', view.id);
    else if (view.kind === 'list') {
        params.set('list', view.scope.kind === 'dfo' ? DFO : view.scope.id);
    }
    writeCarried(params, state);
    return queryString(params);
};

export const exploreHref = (state: ExploreState): string => `${EXPLORE_PATH}${exploreQuery(state)}`;

export const sameView = (a: ExploreView, b: ExploreView): boolean =>
    exploreQuery({ view: a, ...NO_CARRIED }) === exploreQuery({ view: b, ...NO_CARRIED });

export const moveHref = (state: ExploreState, view: ExploreView): string | null =>
    sameView(view, state.view) ? null : exploreHref({ ...state, view });

/**
 * `unknown` is a dataset the URL names and the model lacks. It applies no filter, and the screen
 * names it.
 */
export const checkFilter = (
    model: Pick<Model, 'dataset'>,
    show: DatasetFilter,
): { readonly show: DatasetFilter; readonly unknown: string | null } =>
    show.kind === 'dataset' && !model.dataset(show.id)
        ? { show: NO_FILTER, unknown: show.id }
        : { show, unknown: null };

export const listScopeExists = (model: Pick<Model, 'kind'>, scope: ListScope): boolean => {
    if (scope.kind === 'dfo') return true;
    const kind = model.kind(scope.id);
    return kind === 'class' || kind === 'valueList';
};
