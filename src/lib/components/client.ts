import { apisCall } from '../apis/call.ts';
import { ApisProofError, ApisRedirectError } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';
import { isFrameRow } from '../search/v2/datasets.ts';
import type { ShareRecord } from '../chat/apisShares.ts';
import { warningsOf } from '../search/v2/warnings.ts';
import type {
    ComponentItemRequest,
    ComponentKind,
    ComponentShownRequest,
    FrameRow,
    ItemProblem,
    Warning,
} from '../search/v2/types.ts';
import type { SharedWidget } from './shareChart.ts';
import { type LayoutCard, readPageLayout } from './pageLayout.ts';
import { COMPONENT_ID, componentPath, legacyComponentId, shareCodeOf } from './paths.ts';

export type ComponentBackend = {
    base: string;
    fetch: typeof fetch;
    nameCaller?: (headers: Headers) => void;
    signal?: AbortSignal;
};

/** The ways a line or bar component can be shown. */
const VIEWS = ['line', 'bar', 'table'] as const;

export type ComponentView = (typeof VIEWS)[number];

/** What dfo-apis finds wrong with one item of a page: its place in `items`, the `member` of it at
 *  fault, such as `title`, if one is, and whether asking again can succeed. */
export type ItemFault = Pick<ItemProblem, 'code' | 'cause'> & {
    place: number;
    member?: string;
    retryable: boolean;
};

/** What a read of a component and the answer to a write both state. */
type ComponentBase = {
    id: string;
    /** What the page's `/s/` and `/embed/` addresses show in place of its id. Null on every other
     *  kind, and from an API that gives pages no code. */
    shareCode: string | null;
    kind: ComponentKind;
    /** How a line or bar component is shown, or null when it is shown as its
     *  kind, as it is for a view the site does not know. */
    view: ComponentView | null;
    revision: number;
    createdAt: string;
    published: boolean;
    title: string | null;
    text: string | null;
    dataset: string | null;
    sourceVersion: string | null;
    selection: Record<string, unknown> | null;
    drawnVersion: string | null;
    since: string | null;
    /** How the page's author laid out its items, one entry each, or null when it states none. */
    layout: LayoutCard[] | null;
    /** Whether a page can show a change made after its own revision. Null on
     *  every other kind. */
    live: boolean | null;
};

/** A component as a write stored it, which every write answers. */
export type ComponentStored = ComponentBase & { items: string[] };

/** A component as a read gives it. */
export type Component = ComponentBase & {
    /** The version this revision drew, from its entry in `revisions`. A read of an earlier revision
     *  has it where `drawnVersion` is null. */
    revisionVersion: string | null;
    /** Whether the drawing may not be the latest, of a card that follows its dataset
     *  (`drawn_on.stale`). False from a read that does not say. */
    stale: boolean;
    /** Why a stale drawing gets no later version (`drawn_on.stale_reason`), as served. Null when it is
     *  only behind, and from a read that does not say. */
    staleReason: string | null;
    history: { version: string; since: string }[];
    items: (string | Component)[];
    /** The fault that keeps each item an id, by its place in `items`. Empty from
     *  a read that does not expand the items. */
    problems: Record<number, ItemFault>;
    rows: FrameRow[];
    /** How many of the drawing's rows are not frame rows (isFrameRow), and so
     *  are left out of `rows`. */
    droppedRows: number;
    /** The warnings of the version drawn, in the order served. */
    warnings: Warning[];
    /** The card a data component draws, which only the first-party routes
     *  serve (`readSharedComponent`). Null from every other read. */
    chart: SharedWidget | null;
    /** The link a citation's version is cited by. */
    citeAs: string | null;
    rowsHref: string | null;
    versionDataHref: string | null;
    imageHref: string | null;
};

const DRAWN_KINDS = ['line', 'bar', 'table', 'key_number'] as const;

export type DrawnKind = (typeof DRAWN_KINDS)[number];

export const isDrawn = (kind: unknown): kind is DrawnKind =>
    DRAWN_KINDS.some((drawn) => drawn === kind);

/** Whether dfo-apis draws a card: a data component whose selection has an `intent`. One chosen
 *  without it is rows alone. */
export const hasDrawing = ({ kind, selection }: Pick<Component, 'kind' | 'selection'>): boolean =>
    isDrawn(kind) && asRecord(selection?.intent) !== undefined;

/** What a share's record says of its kind, mode and slots, read from component `share`, whose data
 *  cards are its slots, numbered by their place on the page. */
export const componentRecordOf = (
    share: Component,
): Pick<ShareRecord, 'id' | 'mode' | 'slots'> & { kind: 'canvas' | 'card' } => {
    const page = share.kind === 'page';
    const live = page ? share.live === true : !!share.dataset && !share.sourceVersion;

    return {
        id: share.id,
        kind: page ? 'canvas' : 'card',
        mode: live ? 'live' : 'snapshot',
        slots: (page ? share.items : [share]).flatMap((card, index) =>
            typeof card !== 'string' && isDrawn(card.kind)
                ? [
                      {
                          slot: index + 1,
                          card: {
                              component_id: card.id,
                              revision: card.revision,
                              frame:
                                  card.dataset && card.drawnVersion
                                      ? {
                                            spec_id: card.dataset,
                                            content_version: card.drawnVersion,
                                        }
                                      : null,
                          },
                      },
                  ]
                : [],
        ),
    };
};

const VERSION_DATA = /^\/v2\/datasets\/spec_[a-z0-9]+\/versions\/cv_[a-z0-9]+\/data\?format=csv$/;
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const STRONG_ETAG = /^"[^"\x00-\x20\x7f]+"$/;

export class ComponentError extends Error {
    readonly code: string;
    readonly status?: number;
    /** Whether asking again can succeed: a call that got no answer, or a
     *  refusal a retry can outlive (refusalRetryable). */
    readonly retryable: boolean;
    /** The items at fault, where a refused write of a page names them. */
    readonly items: ItemFault[];

    constructor(code: string, status?: number, retryable = false, items: ItemFault[] = []) {
        super(`dfo-apis components: ${code}`);
        this.name = 'ComponentError';
        this.code = code;
        this.status = status;
        this.retryable = retryable;
        this.items = items;
    }
}

export const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The faults that a list of problems (`ItemProblem`) finds in the items of a page. */
const itemFaultsOf = (value: unknown): ItemFault[] =>
    (Array.isArray(value) ? value : []).flatMap((entry) => {
        const { pointer, code, cause, action } = asRecord(entry) ?? {};
        // The item itself, as /items/3, or a member of it, as /items/3/title.
        const [, place, member] = /^\/items\/(\d+)(?:\/(.+))?$/.exec(text(pointer) ?? '') ?? [];

        return place !== undefined && typeof code === 'string'
            ? [
                  {
                      place: Number(place),
                      ...(member !== undefined && { member }),
                      code,
                      ...(typeof cause === 'string' && { cause }),
                      retryable: action === 'retry',
                  },
              ]
            : [];
    });

const baseOf = (body: Record<string, unknown>): ComponentBase | null => {
    if (
        typeof body.id !== 'string' ||
        !COMPONENT_ID.test(body.id) ||
        typeof body.kind !== 'string' ||
        !body.kind ||
        typeof body.revision !== 'number' ||
        !Number.isSafeInteger(body.revision) ||
        body.revision < 1 ||
        typeof body.created_at !== 'string' ||
        typeof body.published !== 'boolean' ||
        (body.kind === 'page' && typeof body.live !== 'boolean')
    ) {
        return null;
    }

    const source = asRecord(body.source);
    const drawn = asRecord(body.drawn_on);
    const items = Array.isArray(body.items) ? body.items.length : 0;

    return {
        id: body.id,
        shareCode: body.kind === 'page' ? shareCodeOf(body.share_code) : null,
        kind: body.kind,
        view: VIEWS.find((view) => view === body.view) ?? null,
        revision: body.revision,
        createdAt: body.created_at,
        published: body.published,
        title: text(body.title),
        text: text(body.text),
        dataset: text(asRecord(source?.dataset)?.id),
        sourceVersion: text(source?.version),
        selection: asRecord(body.select) ?? null,
        drawnVersion: text(drawn?.version),
        since: text(drawn?.since),
        layout: body.kind === 'page' ? readPageLayout(body.layout, items) : null,
        live: body.kind === 'page' ? (body.live as boolean) : null,
    };
};

/** The component the body of an answer to a write gives, or null. */
const componentStoredOf = (value: unknown): ComponentStored | null => {
    const body = asRecord(value);
    const base = body && baseOf(body);

    if (!base) return null;

    const served: unknown[] = Array.isArray(body.items) ? body.items : [];
    const items = served.filter(
        (item): item is string => typeof item === 'string' && COMPONENT_ID.test(item),
    );

    return items.length === served.length ? { ...base, items } : null;
};

/** The component the body of a read gives, or null. */
export const componentOf = (value: unknown, expanded = true): Component | null => {
    const body = asRecord(value);
    const base = body && baseOf(body);

    if (!base) return null;

    const drawn = asRecord(body.drawn_on);
    const payload = asRecord(body.payload);
    const links = asRecord(body.links);
    const path = componentPath(base.id);
    const items: Component['items'] = [];
    const served: unknown[] = Array.isArray(payload?.rows) ? payload.rows : [];
    const rows = served.filter(isFrameRow);

    if (Array.isArray(body.items)) {
        for (const raw of body.items) {
            if (typeof raw === 'string' && COMPONENT_ID.test(raw)) {
                items.push(raw);
            } else if (expanded) {
                const item = componentOf(raw, false);

                if (!item) return null;
                items.push(item);
            } else {
                return null;
            }
        }
    }

    const entry = (Array.isArray(body.revisions) ? body.revisions : [])
        .map(asRecord)
        .find((revision) => revision?.revision === base.revision);

    return {
        ...base,
        revisionVersion: text(entry?.version),
        stale: drawn?.stale === true,
        staleReason: drawn?.stale === true ? text(drawn.stale_reason) : null,
        history: Array.isArray(body.history)
            ? body.history.flatMap((entry) => {
                  const fields = asRecord(entry);

                  return typeof fields?.version === 'string' && typeof fields.since === 'string'
                      ? [{ version: fields.version, since: fields.since }]
                      : [];
              })
            : [],
        items,
        problems: Object.fromEntries(
            itemFaultsOf(body.problems).flatMap((fault) =>
                typeof items[fault.place] === 'string' ? [[fault.place, fault]] : [],
            ),
        ),
        rows,
        droppedRows: served.length - rows.length,
        warnings: warningsOf(body.warnings),
        chart: null,
        citeAs: text(body.cite_as),
        rowsHref: links?.rows === `${path}?format=csv` ? links.rows : null,
        versionDataHref:
            typeof links?.version_data === 'string' && VERSION_DATA.test(links.version_data)
                ? links.version_data
                : null,
        imageHref: links?.image === `${path}?format=png` ? links.image : null,
    };
};

// The 410 codes of a component or data taken back. `version_expired`, a 410 as well, is a file
// past its keeping.
const WITHDRAWAL_CODES: ReadonlySet<string> = new Set([
    'component_withdrawn',
    'version_withdrawn',
    'version_replaced',
]);

/** Whether `error` refuses a read because the component or its data was withdrawn. */
export const isWithdrawal = (error: unknown): boolean =>
    error instanceof ComponentError && error.status === 410 && WITHDRAWAL_CODES.has(error.code);

/** Whether the item at `place` of `page` is served as an id because it or its data was withdrawn. */
export const isWithdrawnItem = ({ problems }: Component, place: number): boolean =>
    WITHDRAWAL_CODES.has(problems[place]?.code ?? '');

/** The faults that may pass of the items of `page` served as ids. */
export const passingFaults = ({ problems }: Component): ItemFault[] =>
    Object.values(problems).filter(({ retryable }) => retryable);

/** The code of a call that got no reply the site takes. */
const unsentCode = (error: unknown): string =>
    error instanceof ApisRedirectError || error instanceof ApisProofError
        ? error.code
        : 'backend_unreachable';

/** Logs one drawing read of `component` that failed: its code, and the status of a reply. */
export const logDrawingFailure = (component: string, error: unknown): void => {
    const { code, status } =
        error instanceof ComponentError ? error : new ComponentError(unsentCode(error));

    console.error('component drawing failed', { component, status, code });
};

// The longest a call to dfo-apis takes.
const READ_TIMEOUT_MS = 30_000;

export const send = async (
    backend: ComponentBackend,
    path: string,
    init: RequestInit = {},
    token?: string,
): Promise<Response> => {
    const headers = new Headers({ accept: 'application/json', 'accept-encoding': 'identity' });

    new Headers(init.headers).forEach((value, name) => headers.set(name, value));
    backend.nameCaller?.(headers);

    if (token) headers.set('authorization', `Bearer ${token}`);

    return apisCall(backend.fetch, new URL(path, backend.base), {
        cache: 'no-store',
        redirect: 'manual',
        signal: AbortSignal.any([
            AbortSignal.timeout(READ_TIMEOUT_MS),
            ...(backend.signal ? [backend.signal] : []),
        ]),
        ...init,
        headers,
    }).catch((error: unknown) => {
        throw new ComponentError(unsentCode(error), undefined, true);
    });
};

export const refusal = async (res: Response): Promise<ComponentError> => {
    const body = asRecord(await res.json().catch(() => null));
    const code = body?.code;

    return new ComponentError(
        typeof code === 'string' && ERROR_CODE.test(code) ? code : 'backend_refused',
        res.status,
        refusalRetryable(body, res.status),
        // A refusal that lists no items is of the one its own pointer leads to, if any.
        itemFaultsOf(asRecord(body?.params)?.items ?? [body]),
    );
};

/** What a reply's body gives, as `read` reads it. Throws a refusal, and a body `read` cannot take. */
const replyBody = async <T>(res: Response, read: (body: unknown) => T | null): Promise<T> => {
    if (!res.ok) throw await refusal(res);

    const body = read(await res.json().catch(() => null));

    if (body === null) throw new ComponentError('backend_invalid');

    return body;
};

/** The component the reply to a read gives, as `read` reads it. Throws a refusal, and a body that is
 *  no component or not `id`'s. */
export const readBody = async (
    res: Response,
    id: string,
    read: (body: unknown) => Component | null = componentOf,
): Promise<Component> => {
    const component = await replyBody(res, read);

    if (component.id !== id) throw new ComponentError('backend_invalid');

    const dropped = [component, ...component.items].reduce(
        (sum, card) => sum + (typeof card === 'string' ? 0 : card.droppedRows),
        0,
    );

    if (dropped > 0) {
        console.error('component rows dropped', {
            component: component.id,
            dropped,
            reason: 'not_a_frame_row',
        });
    }

    return component;
};

export const readComponent = async (
    backend: ComponentBackend,
    id: string,
    {
        expand = false,
        revision,
        token,
        throwWithdrawn = false,
    }: { expand?: boolean; revision?: number; token?: string; throwWithdrawn?: boolean } = {},
): Promise<{ component: Component; etag: string | null } | null> => {
    if (!COMPONENT_ID.test(id)) return null;

    const query = new URLSearchParams({
        ...(expand ? { expand: 'items' } : {}),
        ...(revision === undefined ? {} : { revision: String(revision) }),
    });
    const res = await send(
        backend,
        `${componentPath(id)}${query.size ? `?${query}` : ''}`,
        {},
        token,
    );

    if (throwWithdrawn && res.status === 410) throw await refusal(res);

    if ([404, 410].includes(res.status)) {
        await res.body?.cancel();

        return null;
    }

    return { component: await readBody(res, id), etag: res.headers.get('etag') };
};

/** A checked same-origin alias published by the current component map. */
export const resolveComponentAlias = async (
    backend: ComponentBackend,
    oldId: string,
    {
        revision,
        token,
        throwWithdrawn = false,
        throwFailed = false,
    }: {
        revision?: number;
        token?: string;
        throwWithdrawn?: boolean;
        throwFailed?: boolean;
    } = {},
): Promise<{ id: string; revision?: number } | null> => {
    if (!legacyComponentId(oldId)) return null;

    const query = revision === undefined ? '' : `?revision=${revision}`;
    const res = await send(backend, `${componentPath(oldId)}${query}`, {}, token);

    if (
        (throwWithdrawn && res.status === 410) ||
        (throwFailed && (res.status >= 500 || res.status === 429))
    ) {
        throw await refusal(res);
    }

    await res.body?.cancel();

    const location = res.headers.get('location');
    const match =
        /^\/v2\/components\/(comp_[0-9A-HJKMNP-TV-Z]{26})(?:\?revision=([1-9][0-9]*))?$/.exec(
            location ?? '',
        );

    if (
        res.status !== 308 ||
        !match?.[1] ||
        (revision === undefined) !== (match[2] === undefined)
    ) {
        return null;
    }

    if (match[2] && !Number.isSafeInteger(Number(match[2]))) return null;

    return { id: match[1], ...(match[2] ? { revision: Number(match[2]) } : {}) };
};

/** Whether `code` is the code of page `id`. The code of a page made from a v1 share is that share's
 *  id, and a v1 share's id can lead to a page that has another code or none. */
export const isCodeOfPage = async (
    backend: ComponentBackend,
    code: string,
    id: string,
): Promise<boolean> =>
    (await readComponent(backend, id, { throwWithdrawn: true }))?.component.shareCode === code;

/** An item of a page to create: a note, or component `from` at its `revision`, shown with the
 *  words and view given here. A `saved` item stays as it is when the page is made. A `live` one
 *  follows its component's dataset, as a copy where the component stays on one version. Any other
 *  follows its component. */
export type PageItem =
    | (ComponentShownRequest & { live?: true })
    | (Pick<ComponentItemRequest, 'title' | 'saved'> & { kind: 'note'; text: string });

export type NewPage = {
    title?: string;
    text?: string;
    items: PageItem[];
    layout?: LayoutCard[];
    /** Only the Library's token may list a page. */
    listed?: true;
};

/** Creates a published page with its items, all or none. Under one `idempotencyKey` (16 to 128
 *  characters of `[A-Za-z0-9_-]`) the API makes one page: the same body again answers it, and
 *  another body is refused `idempotency_key_reused`. */
export const createPage = async (
    backend: ComponentBackend,
    page: NewPage,
    token: string,
    idempotencyKey: string,
): Promise<ComponentStored> =>
    replyBody(
        await send(
            backend,
            '/v2/components',
            {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
                body: JSON.stringify({ kind: 'page', ...page }),
            },
            token,
        ),
        componentStoredOf,
    );

/** Which of the component pages `ids` the caller owns and keeps published, from their own listing. */
export const ownPages = async (
    backend: ComponentBackend,
    ids: readonly string[],
    token: string,
): Promise<ComponentStored[]> => {
    const sought = new Set(ids);
    const pages: ComponentStored[] = [];
    let next: string | null = null;

    while (sought.size > 0) {
        const query = new URLSearchParams({
            owner: 'me',
            page_size: '500',
            ...(next !== null && { page_token: next }),
        });
        const body = await replyBody(
            await send(backend, `/v2/components?${query}`, {}, token),
            (value) => {
                const listing = asRecord(value);

                return Array.isArray(listing?.items) ? { ...listing, items: listing.items } : null;
            },
        );

        for (const item of body.items as unknown[]) {
            if (!sought.delete(String(asRecord(item)?.id))) continue;

            const page = componentStoredOf(item);

            if (page?.published) pages.push(page);
        }

        next = text((body as Record<string, unknown>).next_page_token);

        if (next === null) break;
    }

    return pages;
};

/** Fixes the caller's own page `id` to the data it shows, or withdraws it. False when there is no
 *  such page. */
export const mutatePage = async (
    backend: ComponentBackend,
    id: string,
    token: string,
    action: 'snapshot' | 'delete',
): Promise<boolean> => {
    const current = await readComponent(backend, id, { token });

    if (current === null) return false;
    if (current.component.kind !== 'page') throw new ComponentError('unsupported_kind');
    if (!current.etag || !STRONG_ETAG.test(current.etag)) {
        throw new ComponentError('backend_invalid');
    }

    const match = { 'if-match': current.etag };
    const res = await (action === 'delete'
        ? send(backend, componentPath(id), { method: 'DELETE', headers: match }, token)
        : send(
              backend,
              `${componentPath(id)}/fix`,
              {
                  method: 'POST',
                  headers: { ...match, 'content-type': 'application/json' },
                  body: JSON.stringify({ require_snapshot: true }),
              },
              token,
          ));

    if (!res.ok && res.status !== 404) throw await refusal(res);

    await res.body?.cancel();

    return res.ok;
};
