import { asRecord } from '../asRecord.ts';
import type { TextWidget, Widget } from '../chat/widgets.ts';
import type { LiveFactSummary } from '../studio/liveBackend.ts';
import { widgetFromLiveCard } from '../studio/liveCards.ts';
import { widgetTitle } from '../studio/widgetTitle.ts';
import {
    type Component,
    type ComponentBackend,
    ComponentError,
    type DrawnKind,
    hasDrawing,
    isDrawn,
    isWithdrawal,
    logDrawingFailure,
    READ_TIMEOUT_MS,
    readComponent,
    refusal,
    send,
    text,
} from './client.ts';
import { COMPONENT_ID, componentDrawingPath } from './paths.ts';

/** The Studio card a shared component draws. */
export type SharedWidget = Exclude<Widget, TextWidget>;

// The type the drawing of each kind of data component names.
const DRAWN_TYPES: Record<DrawnKind, string> = {
    line: 'line_chart',
    bar: 'bar_chart',
    table: 'table',
    key_number: 'stat_card',
};

/**
 * The card a component's first-party drawing draws, as Studio draws a live card
 * (`widgetFromLiveCard`), or null for a drawing of another component, revision or kind, and for one
 * that resolves none.
 */
export const shareChartOf = (
    id: string,
    revision: number,
    kind: unknown,
    value: unknown,
): SharedWidget | null => {
    const chart = asRecord(value);
    const drawing = asRecord(chart?.resolved_payload);
    const facts = asRecord(chart?.fact_summary);

    if (
        !isDrawn(kind) ||
        drawing?.component_id !== id ||
        drawing.revision !== revision ||
        asRecord(drawing.component)?.type !== DRAWN_TYPES[kind] ||
        !Array.isArray(facts?.series)
    ) {
        return null;
    }

    // The drawing says what the card is, so the one it fills can be of any kind.
    const drawn = widgetFromLiveCard(
        { kind: 'table', id, title: '', columns: [], rows: [] },
        {
            component_id: id,
            revision,
            payload: drawing,
            fact_summary: facts as LiveFactSummary,
        },
    );

    if (!drawn || drawn.kind === 'text') return null;
    if (widgetTitle(drawn)) return drawn;

    // A drawing with no title takes its first series' name, as a card Studio creates does.
    const title = text(asRecord(facts.series[0])?.label) ?? '';

    return drawn.kind === 'key_number' ? { ...drawn, label: title } : { ...drawn, title };
};

type DrawnCard = Pick<
    Component,
    'id' | 'revision' | 'kind' | 'selection' | 'drawnVersion' | 'since'
>;

/** Whether `card`'s drawing was not read although dfo-apis makes one for it. */
export const drawingUnread = (card: Pick<Component, 'kind' | 'selection' | 'chart'>): boolean =>
    card.chart === null && hasDrawing(card);

/**
 * The card a line, bar, table or key number draws, from the first-party
 * `GET /internal/presentation/components/{id}/drawing`. `backend.fetch` must
 * carry the site's proof (`apisFirstPartyFetch`). The route honours the
 * visitor `token`, so an owner reads an unpublished card. A card with a
 * `since` is read as it is now and names no revision, which draws the version
 * it shows: `?revision=N` draws the one that revision recorded, older once the
 * card has refreshed. A card saved in a page's slot has no `since` and names
 * its revision. `withdrawn` when dfo-apis refuses the drawing because the card
 * or its data was withdrawn (`isWithdrawal`). Null for a card with no drawing,
 * on any other refusal, and for a drawing of another card, revision or version
 * than `card` shows. A read that yields no card logs its status and code.
 */
export const readComponentChart = async (
    backend: ComponentBackend,
    card: DrawnCard,
    token?: string,
): Promise<SharedWidget | 'withdrawn' | null> => {
    if (!hasDrawing(card) || !COMPONENT_ID.test(card.id)) return null;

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

        return isWithdrawal(error) ? 'withdrawn' : null;
    }
};

// A page view's chart reads count against the one allowance every visitor shares.
const CHART_READ_CONCURRENCY = 3;

// The chart of each of `cards` that was read, CHART_READ_CONCURRENCY at a time, for READ_TIMEOUT_MS
// at most. `all` ends the reads, the ones under way included, at the first that yields no card.
const readCharts = async (
    backend: ComponentBackend,
    cards: readonly Component[],
    { token, all = false }: { token?: string; all?: boolean } = {},
): Promise<Map<Component, SharedWidget | 'withdrawn' | null>> => {
    const charts = new Map<Component, SharedWidget | 'withdrawn' | null>();
    const ended = new AbortController();
    const signal = AbortSignal.any([
        AbortSignal.timeout(READ_TIMEOUT_MS),
        ended.signal,
        ...(backend.signal ? [backend.signal] : []),
    ]);

    for (let start = 0; start < cards.length && !signal.aborted; start += CHART_READ_CONCURRENCY) {
        await Promise.all(
            cards.slice(start, start + CHART_READ_CONCURRENCY).map(async (card) => {
                const chart = await readComponentChart({ ...backend, signal }, card, token);

                charts.set(card, chart);
                if (all && (chart === null || chart === 'withdrawn')) ended.abort();
            }),
        );
    }

    return charts;
};

/** Whether dfo-apis draws every one of `cards` for this site to show. A card's `intent` says it has
 *  a drawing, which dfo-apis can still refuse or answer without its chart. */
export const everyCardDraws = async (
    backend: ComponentBackend,
    cards: readonly Component[],
): Promise<boolean> => {
    const charts = await readCharts(backend, cards, { all: true });

    return cards.every((card) => {
        const chart = charts.get(card);

        return chart !== undefined && chart !== null && chart !== 'withdrawn';
    });
};

/** `component` and its expanded items with the card each data component draws
 *  (`readCharts`). A drawing not read within READ_TIMEOUT_MS of the first is
 *  null, as a failed read is, and one line logs how many were never asked for.
 *  A withdrawn item becomes its id, as an item dfo-apis does not serve is, so
 *  nothing read of it earlier is shown. Null when `component` itself is
 *  withdrawn. */
export const withCharts = async (
    backend: ComponentBackend,
    component: Component,
    token?: string,
): Promise<Component | null> => {
    const cards = [component, ...component.items].filter(
        (card): card is Component => typeof card !== 'string' && hasDrawing(card),
    );
    const charts = await readCharts(backend, cards, { token });

    if (charts.size < cards.length) {
        console.error('component drawings skipped at the deadline', {
            component: component.id,
            skipped: cards.length - charts.size,
        });
    }

    const drawn = (card: Component): Component | null => {
        const chart = charts.get(card) ?? null;

        return chart === 'withdrawn' ? null : { ...card, chart };
    };
    const shown = drawn(component);

    return (
        shown && {
            ...shown,
            items: component.items.map((item) =>
                typeof item === 'string' ? item : (drawn(item) ?? item.id),
            ),
        }
    );
};

// Whether the one card of page `component`, shown as `shown`, was withdrawn. dfo-apis serves a card
// it cannot show as its id, whatever the cause, so only that card's own refusal tells.
const soleCardWithdrawn = async (
    backend: ComponentBackend,
    component: Component,
    shown: Component,
): Promise<boolean> => {
    const [item, ...others] = shown.items;

    if (component.kind !== 'page' || others.length > 0 || typeof item !== 'string') return false;

    // Served whole, and made an id by `withCharts` for its withdrawn drawing.
    if (typeof component.items[0] !== 'string') return true;

    try {
        await readComponent(backend, item, { throwWithdrawn: true });

        return false;
    } catch (error) {
        if (isWithdrawal(error)) return true;

        console.error('component_item_unavailable', {
            component: item,
            code: error instanceof ComponentError ? error.code : String(error),
        });

        return false;
    }
};

/**
 * Published component `id` with its charts, `withdrawn` when dfo-apis says it or its data was
 * taken back (`isWithdrawal`), or null when it is missing, private, or past its keeping. Any other
 * failed read throws. `drawings` is the backend `withCharts` reads. Without `expand` a page's items
 * are ids, and none of their charts is read. With `bySoleCard` a page of one card is withdrawn
 * when that card is.
 */
export const readSharedComponent = async (
    backend: ComponentBackend,
    drawings: ComponentBackend,
    id: string,
    { expand = true, bySoleCard = false }: { expand?: boolean; bySoleCard?: boolean } = {},
): Promise<Component | 'withdrawn' | null> => {
    try {
        const found = await readComponent(backend, id, { expand, throwWithdrawn: true });

        if (!found?.component.published) return null;

        const shown = await withCharts(drawings, found.component);

        return !shown || (bySoleCard && (await soleCardWithdrawn(backend, found.component, shown)))
            ? 'withdrawn'
            : shown;
    } catch (error) {
        if (isWithdrawal(error)) return 'withdrawn';
        if (error instanceof ComponentError && error.status === 410) return null;

        throw error;
    }
};
