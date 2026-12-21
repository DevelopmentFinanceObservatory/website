import { apisCall } from '../apis/call.ts';
import { ApisRedirectError } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import type { ChartWidget } from '../chat/widgets.ts';
import { isFrameRow } from '../search/v2/datasets.ts';
import type { ComponentKind, FrameRow } from '../search/v2/types.ts';
import { shareChartOf } from './shareChart.ts';
import { COMPONENT_ID, componentDrawingPath, componentPath, legacyComponentId } from './paths.ts';

export type ComponentBackend = {
    base: string;
    fetch: typeof fetch;
    nameCaller?: (headers: Headers) => void;
    signal?: AbortSignal;
};

export type Component = {
    id: string;
    kind: ComponentKind;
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
    history: { version: string; since: string }[];
    items: (string | Component)[];
    /** Whether a page can show a change made after its own revision. Null on
     *  every other kind. */
    live: boolean | null;
    rows: FrameRow[];
    /** A line or bar card's drawing, which only the first-party drawing route
     *  serves (`withDrawings`). Null from every other read. */
    chart: ChartWidget | null;
    /** How to cite a citation's version, as the API words it. */
    citeAs: string | null;
    rowsHref: string | null;
    versionDataHref: string | null;
    /** A citation's version facts. */
    versionHref: string | null;
    imageHref: string | null;
};

const VERSION = /^\/v2\/datasets\/spec_[a-z0-9]+\/versions\/cv_[a-z0-9]+$/;
const VERSION_DATA = /^\/v2\/datasets\/spec_[a-z0-9]+\/versions\/cv_[a-z0-9]+\/data\?format=csv$/;
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/;
const STRONG_ETAG = /^"[^"\x00-\x20\x7f]+"$/;

export class ComponentError extends Error {
    readonly code: string;
    readonly status?: number;

    constructor(code: string, status?: number) {
        super(`dfo-apis components: ${code}`);
        this.name = 'ComponentError';
        this.code = code;
        this.status = status;
    }
}

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

export const componentOf = (value: unknown, expanded = true): Component | null => {
    const body = asRecord(value);

    if (
        !body ||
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
    const payload = asRecord(body.payload);
    const links = asRecord(body.links);
    const path = componentPath(body.id);
    const items: Component['items'] = [];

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

    return {
        id: body.id,
        kind: body.kind,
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
        history: Array.isArray(body.history)
            ? body.history.flatMap((entry) => {
                  const fields = asRecord(entry);

                  return typeof fields?.version === 'string' && typeof fields.since === 'string'
                      ? [{ version: fields.version, since: fields.since }]
                      : [];
              })
            : [],
        items,
        live: body.kind === 'page' ? (body.live as boolean) : null,
        rows: Array.isArray(payload?.rows) ? payload.rows.filter(isFrameRow) : [],
        chart: null,
        citeAs: text(body.cite_as),
        rowsHref: links?.rows === `${path}?format=csv` ? links.rows : null,
        versionDataHref:
            typeof links?.version_data === 'string' && VERSION_DATA.test(links.version_data)
                ? links.version_data
                : null,
        versionHref:
            typeof links?.version === 'string' && VERSION.test(links.version)
                ? links.version
                : null,
        imageHref: links?.image === `${path}?format=png` ? links.image : null,
    };
};

const send = async (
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
            AbortSignal.timeout(30_000),
            ...(backend.signal ? [backend.signal] : []),
        ]),
        ...init,
        headers,
    }).catch((error: unknown) => {
        throw new ComponentError(
            error instanceof ApisRedirectError ? error.code : 'backend_unreachable',
        );
    });
};

const refusal = async (res: Response): Promise<ComponentError> => {
    const body = asRecord(await res.json().catch(() => null));
    const code = body?.code;

    return new ComponentError(
        typeof code === 'string' && ERROR_CODE.test(code) ? code : 'backend_refused',
        res.status,
    );
};

const readBody = async (res: Response, id?: string): Promise<Component> => {
    if (!res.ok) throw await refusal(res);

    const component = componentOf(await res.json().catch(() => null));

    if (!component || (id && component.id !== id)) {
        throw new ComponentError('backend_invalid');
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

/**
 * A line or bar card's chart, drawn on its recorded version by the
 * first-party `GET /internal/presentation/components/{id}/drawing?revision=N`.
 * `backend.fetch` must carry the site's proof (`apisFirstPartyFetch`). The
 * route honours the visitor `token`, so an owner reads an unpublished card.
 * An old id answers through the route's 308, so its drawing is of the card and
 * revision the old ones map to. Null for every other kind, on any refusal, and
 * for a drawing of another card or revision. A read that fails before a reply,
 * a refused redirect included, logs its code.
 */
export const readComponentChart = async (
    backend: ComponentBackend,
    card: Pick<Component, 'id' | 'revision' | 'kind'>,
    token?: string,
): Promise<ChartWidget | null> => {
    const old = legacyComponentId(card.id);

    if ((card.kind !== 'line' && card.kind !== 'bar') || (!old && !COMPONENT_ID.test(card.id))) {
        return null;
    }

    const res = await send(
        backend,
        `${componentDrawingPath(card.id)}?revision=${card.revision}`,
        {},
        token,
    ).catch((error: ComponentError) => {
        console.error('component drawing failed', { component: card.id, code: error.code });

        return null;
    });

    if (!res?.ok) {
        await res?.body?.cancel();

        return null;
    }

    const body = asRecord(await res.json().catch(() => null));
    const { id, revision } = old
        ? { id: text(body?.id) ?? '', revision: Number(body?.revision) }
        : card;

    return COMPONENT_ID.test(id) && body?.id === id && body.revision === revision
        ? shareChartOf(id, revision, card.kind, asRecord(body.payload)?.chart)
        : null;
};

/** `component` and its expanded items with each line or bar card's chart
 *  (`readComponentChart`), read together: a page holds 24 items at most. */
export const withCharts = async (
    backend: ComponentBackend,
    component: Component,
    token?: string,
): Promise<Component> => {
    const draw = async (card: Component): Promise<Component> => ({
        ...card,
        chart: await readComponentChart(backend, card, token),
    });
    const [drawn, items] = await Promise.all([
        draw(component),
        Promise.all(component.items.map((item) => (typeof item === 'string' ? item : draw(item)))),
    ]);

    return { ...drawn, items };
};

/** A checked same-origin alias published by the current component map. */
export const resolveComponentAlias = async (
    backend: ComponentBackend,
    oldId: string,
    {
        revision,
        token,
        throwWithdrawn = false,
    }: { revision?: number; token?: string; throwWithdrawn?: boolean } = {},
): Promise<{ id: string; revision?: number } | null> => {
    if (!legacyComponentId(oldId)) return null;

    const query = revision === undefined ? '' : `?revision=${revision}`;
    const res = await send(backend, `${componentPath(oldId)}${query}`, {}, token);

    if (throwWithdrawn && res.status === 410) throw await refusal(res);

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

/** Creates a component. Under one `idempotencyKey` (16 to 128 characters of
 *  `[A-Za-z0-9_-]`) the API makes one component: the same body again answers
 *  it, and another body is refused `idempotency_key_reused`. */
export const createComponent = async (
    backend: ComponentBackend,
    draft: {
        kind: Component['kind'];
        title?: string;
        text?: string;
        items?: string[];
        source?: { dataset: string; version?: string };
        select?: Record<string, unknown>;
        published?: boolean;
    },
    token: string,
    idempotencyKey: string,
): Promise<Component> => {
    const res = await send(
        backend,
        '/v2/components',
        {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
            body: JSON.stringify({ published: true, ...draft }),
        },
        token,
    );

    return readBody(res);
};

export const mutatePage = async (
    backend: ComponentBackend,
    id: string,
    token: string,
    action: 'snapshot' | 'delete' | 'publish',
    { revision, listed = false }: { revision?: number; listed?: boolean } = {},
): Promise<boolean> => {
    const current = await readComponent(backend, id, { token });

    if (current === null) return false;
    if (revision !== undefined && current.component.revision !== revision) {
        throw new ComponentError('edit_conflict', 409);
    }

    if (current.component.kind !== 'page') throw new ComponentError('unsupported_kind');
    if (!current.etag || !STRONG_ETAG.test(current.etag)) {
        throw new ComponentError('backend_invalid');
    }

    const patch =
        action === 'snapshot'
            ? { fix: true, require_snapshot: true }
            : { published: true, ...(listed ? { listed } : {}) };
    const res = await send(
        backend,
        componentPath(id),
        {
            method: action === 'delete' ? 'DELETE' : 'PATCH',
            headers: {
                'if-match': current.etag,
                ...(action === 'delete' ? {} : { 'content-type': 'application/merge-patch+json' }),
            },
            ...(action === 'delete' ? {} : { body: JSON.stringify(patch) }),
        },
        token,
    );

    if (!res.ok && res.status !== 404) throw await refusal(res);

    await res.body?.cancel();

    return res.ok;
};
