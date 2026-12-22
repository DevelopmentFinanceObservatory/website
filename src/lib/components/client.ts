import { apisCall } from '../apis/call.ts';
import { ApisProofError, ApisRedirectError } from '../apisAuth.ts';
import { asRecord } from '../asRecord.ts';
import type { ChartWidget } from '../chat/widgets.ts';
import { refusalRetryable } from '../search/refusalRetryable.ts';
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
    /** How many of the drawing's rows are not frame rows (isFrameRow), and so
     *  are left out of `rows`. */
    droppedRows: number;
    /** A line or bar card's drawing, which only the first-party drawing route
     *  serves (`withCharts`). Null from every other read. */
    chart: ChartWidget | null;
    /** The link a citation's version is cited by. */
    citeAs: string | null;
    rowsHref: string | null;
    versionDataHref: string | null;
    imageHref: string | null;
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

    constructor(code: string, status?: number, retryable = false) {
        super(`dfo-apis components: ${code}`);
        this.name = 'ComponentError';
        this.code = code;
        this.status = status;
        this.retryable = retryable;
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
        rows,
        droppedRows: served.length - rows.length,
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

// The longest a call to dfo-apis takes, and the longest a page's charts take together.
const READ_TIMEOUT_MS = 30_000;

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
    );
};

const readBody = async (res: Response, id?: string): Promise<Component> => {
    if (!res.ok) throw await refusal(res);

    const component = componentOf(await res.json().catch(() => null));

    if (!component || (id && component.id !== id)) {
        throw new ComponentError('backend_invalid');
    }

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

const drawsChart = ({ kind }: Pick<Component, 'kind'>): boolean =>
    kind === 'line' || kind === 'bar';

/**
 * A line or bar card's chart from the first-party
 * `GET /internal/presentation/components/{id}/drawing`. `backend.fetch` must
 * carry the site's proof (`apisFirstPartyFetch`). The route honours the
 * visitor `token`, so an owner reads an unpublished card. A card with a
 * `since` is read as it is now and names no revision, which draws the version
 * it shows: `?revision=N` draws the one that revision recorded, older once the
 * card has refreshed. A card saved in a page's slot has no `since` and names
 * its revision. Null for every other kind, on any refusal, and for a
 * drawing of another card, revision or version than `card` shows. A read that
 * yields no chart logs its status and code.
 */
export const readComponentChart = async (
    backend: ComponentBackend,
    card: Pick<Component, 'id' | 'revision' | 'kind' | 'drawnVersion' | 'since'>,
    token?: string,
): Promise<ChartWidget | null> => {
    if (!drawsChart(card) || !COMPONENT_ID.test(card.id)) return null;

    // A slot saved with the page has no `since`. Any other drawn card has one.
    const query = card.since === null ? `?revision=${card.revision}` : '';

    try {
        const res = await send(backend, `${componentDrawingPath(card.id)}${query}`, {}, token);

        if (!res.ok) throw await refusal(res);

        const body = asRecord(await res.json().catch(() => null));

        if (body?.id !== card.id || body.revision !== card.revision) {
            throw new ComponentError('backend_invalid', res.status);
        }

        // The card refreshed between its read and this one, so its rows are of another version.
        if (text(asRecord(body.drawn_on)?.version) !== card.drawnVersion) {
            throw new ComponentError('drawn_version_changed', res.status);
        }

        const chart = shareChartOf(
            card.id,
            card.revision,
            card.kind,
            asRecord(body.payload)?.chart,
        );

        if (!chart) throw new ComponentError('backend_invalid', res.status);

        return chart;
    } catch (error) {
        logDrawingFailure(card.id, error);

        return null;
    }
};

// A page view's chart reads count against the one allowance every visitor shares.
const CHART_READ_CONCURRENCY = 3;

/** `component` and its expanded items with each line or bar card's chart
 *  (`readComponentChart`), read CHART_READ_CONCURRENCY at a time. A chart not
 *  read within READ_TIMEOUT_MS of the first is null, as a failed read is, and
 *  one line logs how many were never asked for. */
export const withCharts = async (
    backend: ComponentBackend,
    component: Component,
    token?: string,
): Promise<Component> => {
    const cards = [component, ...component.items].filter(
        (card): card is Component => typeof card !== 'string' && drawsChart(card),
    );
    const charts = new Map<Component, ChartWidget | null>();
    const deadline = AbortSignal.timeout(READ_TIMEOUT_MS);
    const bounded = {
        ...backend,
        signal: backend.signal ? AbortSignal.any([deadline, backend.signal]) : deadline,
    };

    for (
        let start = 0;
        start < cards.length && !bounded.signal.aborted;
        start += CHART_READ_CONCURRENCY
    ) {
        await Promise.all(
            cards
                .slice(start, start + CHART_READ_CONCURRENCY)
                .map(async (card) =>
                    charts.set(card, await readComponentChart(bounded, card, token)),
                ),
        );
    }

    if (charts.size < cards.length) {
        console.error('component drawings skipped at the deadline', {
            component: component.id,
            skipped: cards.length - charts.size,
        });
    }

    const drawn = (card: Component): Component => ({ ...card, chart: charts.get(card) ?? null });

    return {
        ...drawn(component),
        items: component.items.map((item) => (typeof item === 'string' ? item : drawn(item))),
    };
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
 *  it, and another body is refused `idempotency_key_reused`. `onMade` gets the
 *  id of a component this call made, which the API answers 201, and is not
 *  called for one an earlier call made. */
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
    onMade?: (id: string) => void,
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
    const component = await readBody(res);

    if (res.status === 201) onMade?.(component.id);

    return component;
};

/** Withdraws the caller's own component `id`. */
export const withdrawComponent = async (
    backend: ComponentBackend,
    id: string,
    token: string,
): Promise<void> => {
    const current = await readComponent(backend, id, { token });

    if (current === null) return;
    if (!current.etag) throw new ComponentError('backend_invalid');

    const res = await send(
        backend,
        componentPath(id),
        { method: 'DELETE', headers: { 'if-match': current.etag } },
        token,
    );

    if (!res.ok && res.status !== 404) throw await refusal(res);

    await res.body?.cancel();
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
